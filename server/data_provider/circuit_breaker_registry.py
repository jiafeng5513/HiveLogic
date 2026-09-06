# -*- coding: utf-8 -*-
"""
===================================
熔断器注册表（Circuit Breaker Registry）
===================================

按 (source, datatype) 维度管理熔断状态：每个 datatype 一个
``CircuitBreaker`` 实例，数据源状态以 source 为键存于对应实例内。
"""

from __future__ import annotations

from threading import RLock
from typing import Any, Dict, Optional

from data_provider.circuit_breaker import CircuitBreaker


class CircuitBreakerRegistry:
    """按 datatype 维度创建/持有 CircuitBreaker 实例。"""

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
