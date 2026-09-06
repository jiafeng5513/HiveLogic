# -*- coding: utf-8 -*-
"""
===================================
统一熔断器（Unified Circuit Breaker）
===================================

行情数据网关 Phase 3：合并两套并行的熔断/健康实现——
- ``realtime_types.CircuitBreaker``（三态状态机，固定冷却）
- ``data_source_chain._SourceHealth``（指数退避 + 401/403 永久跳过）

语义决策（01 计划决策记录第 3 条）：
- 保留 CircuitBreaker 三态语义（closed/open/half-open）
- 冷却曲线吸收指数退避：``min(base * 2^(failures - threshold), max)``
- 401/403 经 ``src.errors.classify_exception`` 识别为 AuthFailedError 后
  **永久跳过**该数据源（进程内有效，reset/重启可恢复）
"""

from __future__ import annotations

import logging
import time
from threading import RLock
from typing import Any, Dict, Optional

from src.errors import AuthFailedError, RateLimitedError, classify_exception

logger = logging.getLogger(__name__)


class CircuitBreaker:
    """
    统一熔断器 - 管理单一 datatype 下各数据源的熔断/冷却状态

    状态机：
    CLOSED（正常） --失败N次--> OPEN（熔断）--冷却到期--> HALF_OPEN（半开）
    HALF_OPEN --成功--> CLOSED
    HALF_OPEN --失败--> OPEN（冷却时长按指数曲线增长）
    任意状态 --401/403--> OPEN + permanent（永久跳过，直至 reset）

    与旧版 realtime_types.CircuitBreaker 的差异：
    - 冷却时长由固定值改为指数退避 min(base * 2^n, max)
    - record_failure 的 error 参数可接收异常对象，经统一异常族分类
    - 实例绑定 datatype，用于日志与异常分类上下文
    """

    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"

    def __init__(
        self,
        datatype: str = "default",
        *,
        failure_threshold: int = 3,
        base_cooldown_seconds: float = 2.0,
        max_cooldown_seconds: float = 300.0,
        half_open_max_calls: int = 1,
    ):
        self.datatype = datatype
        self.failure_threshold = failure_threshold
        self.base_cooldown_seconds = base_cooldown_seconds
        self.max_cooldown_seconds = max_cooldown_seconds
        self.half_open_max_calls = half_open_max_calls

        # 各数据源状态 {source: {state, failures, last_failure_time, half_open_calls, permanent, last_error}}
        self._states: Dict[str, Dict[str, Any]] = {}
        self._lock = RLock()

    # ------------------------------------------------------------------
    # 内部工具
    # ------------------------------------------------------------------

    def _get_state_locked(self, source: str) -> Dict[str, Any]:
        """获取或初始化数据源状态（调用方需持有锁）。"""
        if source not in self._states:
            self._states[source] = {
                "state": self.CLOSED,
                "failures": 0,
                "last_failure_time": 0.0,
                "half_open_calls": 0,
                "permanent": False,
                "last_error": None,
            }
        return self._states[source]

    def _current_cooldown_locked(self, state: Dict[str, Any]) -> float:
        """按指数退避曲线计算当前冷却时长（调用方需持有锁）。"""
        exponent = max(0, state["failures"] - self.failure_threshold)
        return min(self.base_cooldown_seconds * (2 ** exponent), self.max_cooldown_seconds)

    # ------------------------------------------------------------------
    # 查询
    # ------------------------------------------------------------------

    def is_available(self, source: str) -> bool:
        """
        检查数据源是否可用

        返回 True 表示可以尝试请求；False 表示应跳过（熔断中或永久跳过）。
        """
        with self._lock:
            state = self._get_state_locked(source)

            if state["permanent"]:
                return False

            if state["state"] == self.CLOSED:
                return True

            current_time = time.time()
            cooldown = self._current_cooldown_locked(state)

            if state["state"] == self.OPEN:
                elapsed = current_time - state["last_failure_time"]
                if elapsed >= cooldown:
                    state["state"] = self.HALF_OPEN
                    state["half_open_calls"] = 0
                    state["last_failure_time"] = current_time
                    logger.info(f"[熔断器] {source}({self.datatype}) 冷却完成，进入半开状态")
                else:
                    logger.debug(
                        f"[熔断器] {source}({self.datatype}) 熔断中，剩余冷却 {cooldown - elapsed:.0f}s"
                    )
                    return False

            if state["state"] == self.HALF_OPEN:
                if state["half_open_calls"] < self.half_open_max_calls:
                    state["half_open_calls"] += 1
                    return True
                # 探测名额已用完且冷却再次到期仍无回调：重置名额重新探测，
                # 避免永久卡在 HALF_OPEN。
                if current_time - state["last_failure_time"] >= cooldown:
                    state["half_open_calls"] = 1
                    state["last_failure_time"] = current_time
                    logger.info(f"[熔断器] {source}({self.datatype}) 半开探测超时，重新探测")
                    return True
                return False

            return True

    # ------------------------------------------------------------------
    # 结果上报
    # ------------------------------------------------------------------

    def record_success(self, source: str) -> None:
        """记录成功请求：完全恢复（含清除永久跳过标记）。"""
        with self._lock:
            state = self._get_state_locked(source)
            if state["state"] == self.HALF_OPEN:
                logger.info(f"[熔断器] {source}({self.datatype}) 半开探测成功，恢复正常")
            state["state"] = self.CLOSED
            state["failures"] = 0
            state["half_open_calls"] = 0
            state["permanent"] = False
            state["last_error"] = None

    def record_failure(self, source: str, error: Any = None) -> None:
        """记录失败请求。

        ``error`` 兼容两种形态：
        - 异常对象：经 ``classify_exception`` 分类；AuthFailedError（401/403）
          进入永久跳过；RateLimitedError 告警但按普通失败计数
        - 字符串/None：保持旧行为，仅计数
        """
        permanent = False
        error_text: Optional[str] = None

        if isinstance(error, BaseException):
            classified = classify_exception(error, source=source, datatype=self.datatype)
            error_text = str(classified)
            if isinstance(classified, AuthFailedError):
                permanent = True
            elif isinstance(classified, RateLimitedError):
                logger.warning(f"[熔断器] {source}({self.datatype}) 触发速率限制: {error_text}")
        elif error:
            error_text = str(error)

        with self._lock:
            state = self._get_state_locked(source)
            state["failures"] += 1
            state["last_failure_time"] = time.time()
            if error_text:
                state["last_error"] = error_text

            if permanent:
                state["permanent"] = True
                state["state"] = self.OPEN
                logger.warning(
                    f"[熔断器] {source}({self.datatype}) 认证失败（401/403），永久跳过该数据源: {error_text}"
                )
                return

            if state["state"] == self.HALF_OPEN:
                state["state"] = self.OPEN
                state["half_open_calls"] = 0
                cooldown = self._current_cooldown_locked(state)
                logger.warning(
                    f"[熔断器] {source}({self.datatype}) 半开探测失败，继续熔断 {cooldown:.0f}s"
                )
            elif state["failures"] >= self.failure_threshold:
                state["state"] = self.OPEN
                cooldown = self._current_cooldown_locked(state)
                logger.warning(
                    f"[熔断器] {source}({self.datatype}) 连续失败 {state['failures']} 次，"
                    f"进入熔断状态（冷却 {cooldown:.0f}s）"
                )

    def record_inconclusive(self, source: str) -> None:
        """记录不确定的探测结果（如返回 None）。

        仅影响 HALF_OPEN 状态：转回 OPEN 以便冷却后重新探测。
        CLOSED 状态下为空操作，不影响失败计数。
        """
        with self._lock:
            state = self._get_state_locked(source)
            if state["state"] == self.HALF_OPEN:
                state["state"] = self.OPEN
                state["half_open_calls"] = 0
                state["last_failure_time"] = time.time()
                logger.info(f"[熔断器] {source}({self.datatype}) 半开探测结果不确定，重新进入冷却")

    # ------------------------------------------------------------------
    # 诊断与重置
    # ------------------------------------------------------------------

    def get_status(self) -> Dict[str, str]:
        """获取所有数据源状态摘要（兼容旧接口）。"""
        with self._lock:
            return {
                source: info["state"] + ("(permanent)" if info["permanent"] else "")
                for source, info in self._states.items()
            }

    def get_health_report(self) -> Dict[str, Dict[str, Any]]:
        """获取详细健康报告（供健康端点/日志诊断）。"""
        with self._lock:
            return {
                source: {
                    "state": info["state"],
                    "failures": info["failures"],
                    "permanent": info["permanent"],
                    "cooldown_s": round(self._current_cooldown_locked(info), 1),
                    "last_error": info["last_error"],
                }
                for source, info in self._states.items()
            }

    def reset(self, source: Optional[str] = None) -> None:
        """重置熔断器状态（含永久跳过标记）。"""
        with self._lock:
            if source:
                if source in self._states:
                    del self._states[source]
            else:
                self._states.clear()


class CircuitBreakerRegistry:
    """
    熔断器注册表：按 (source, datatype) 维度管理熔断状态。

    每个 datatype 一个 CircuitBreaker 实例（各自独立的阈值/冷却配置），
    数据源状态以 source 为键存于对应 datatype 的实例内，
    因此 (source, datatype) 唯一确定一个熔断状态。
    """

    # 预置 datatype 配置（沿用旧全局熔断器的阈值语义；
    # 冷却统一为指数退避 2s 起步、300s 上限——01 计划决策记录第 3 条）
    _PRESET_CONFIGS: Dict[str, Dict[str, Any]] = {
        "realtime": {"failure_threshold": 3},
        "chip": {"failure_threshold": 2},
    }

    def __init__(self):
        self._lock = RLock()
        self._configs: Dict[str, Dict[str, Any]] = {
            k: dict(v) for k, v in self._PRESET_CONFIGS.items()
        }
        self._breakers: Dict[str, CircuitBreaker] = {}

    def configure(
        self,
        datatype: str,
        *,
        failure_threshold: int = 3,
        base_cooldown_seconds: float = 2.0,
        max_cooldown_seconds: float = 300.0,
        half_open_max_calls: int = 1,
    ) -> CircuitBreaker:
        """配置（或重配）某 datatype 的熔断参数，返回对应实例。"""
        config = {
            "failure_threshold": failure_threshold,
            "base_cooldown_seconds": base_cooldown_seconds,
            "max_cooldown_seconds": max_cooldown_seconds,
            "half_open_max_calls": half_open_max_calls,
        }
        with self._lock:
            self._configs[datatype] = config
            breaker = self._breakers.get(datatype)
            if breaker is None:
                breaker = CircuitBreaker(datatype=datatype, **config)
                self._breakers[datatype] = breaker
            else:
                breaker.failure_threshold = failure_threshold
                breaker.base_cooldown_seconds = base_cooldown_seconds
                breaker.max_cooldown_seconds = max_cooldown_seconds
                breaker.half_open_max_calls = half_open_max_calls
            return breaker

    def for_datatype(self, datatype: str) -> CircuitBreaker:
        """获取某 datatype 的熔断器实例（未配置时按默认参数惰性创建）。"""
        with self._lock:
            breaker = self._breakers.get(datatype)
            if breaker is None:
                config = self._configs.get(datatype, {})
                breaker = CircuitBreaker(datatype=datatype, **config)
                self._breakers[datatype] = breaker
            return breaker

    # ------------------------------------------------------------------
    # 便捷委托（带 datatype 维度）
    # ------------------------------------------------------------------

    def is_available(self, source: str, datatype: str = "default") -> bool:
        return self.for_datatype(datatype).is_available(source)

    def record_success(self, source: str, datatype: str = "default") -> None:
        self.for_datatype(datatype).record_success(source)

    def record_failure(self, source: str, datatype: str = "default", error: Any = None) -> None:
        self.for_datatype(datatype).record_failure(source, error)

    def record_inconclusive(self, source: str, datatype: str = "default") -> None:
        self.for_datatype(datatype).record_inconclusive(source)

    # ------------------------------------------------------------------
    # 诊断与重置
    # ------------------------------------------------------------------

    def get_health_report(self) -> Dict[str, Dict[str, Dict[str, Any]]]:
        """{datatype: {source: {...}}} 全量健康报告。"""
        with self._lock:
            return {
                datatype: breaker.get_health_report()
                for datatype, breaker in self._breakers.items()
            }

    def reset(self, source: Optional[str] = None, datatype: Optional[str] = None) -> None:
        """重置：指定 datatype 只清该实例；全空则清全部。"""
        with self._lock:
            if datatype is not None:
                breaker = self._breakers.get(datatype)
                if breaker is not None:
                    breaker.reset(source)
            else:
                for breaker in self._breakers.values():
                    breaker.reset(source)


_default_registry = CircuitBreakerRegistry()


def get_circuit_breaker_registry() -> CircuitBreakerRegistry:
    """获取全局默认熔断器注册表。"""
    return _default_registry
