# -*- coding: utf-8 -*-
"""
===================================
数据源优先级链管理器 (DataSourceChain)
===================================

为每个数据类别（标的列表、K线、实时行情）维护一个有序数据源队列。
请求时从最高优先级源开始尝试，若失败则自动降级到下一级。

健康检查：
- 成功请求时标记为健康
- 失败时记录次数，触发指数退避
- 权限/配额错误 vs 临时错误区分处理
"""

import logging
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

from data_provider.circuit_breaker import CircuitBreaker
from data_provider.circuit_breaker_registry import CircuitBreakerRegistry

logger = logging.getLogger(__name__)


class AllSourcesFailedError(Exception):
    """所有数据源均不可用"""

    def __init__(self, category: str, errors: Optional[List[str]] = None):
        self.category = category
        self.errors = errors or []
        detail = "; ".join(self.errors) if self.errors else "无详情"
        super().__init__(f"[{category}] 所有数据源均失败: {detail}")


@dataclass
class DataSource:
    """一个数据源适配器描述"""
    name: str
    fetch: Callable  # async 或 sync callable
    enabled: bool = True


class DataSourceChain:
    """数据源优先级链管理器"""

    # 指数退避最大冷却时间 (秒)
    MAX_COOLDOWN = 300

    def __init__(self, registry: Optional[CircuitBreakerRegistry] = None):
        self._chains: Dict[str, List[DataSource]] = {}
        self._registered: Dict[str, List[str]] = {}
        self._breakers = registry or CircuitBreakerRegistry()

    def register(self, category: str, sources: List[DataSource]) -> None:
        """注册某数据类别的优先级链。

        Args:
            category: 如 "symbols:cn_stock", "kline:cn", "realtime:crypto"
            sources: 有序数据源列表 (高优先级在前)
        """
        self._chains[category] = sources
        self._registered[category] = [src.name for src in sources]
        self._breakers.configure(
            category,
            failure_threshold=1,
            base_cooldown_seconds=2.0,
            max_cooldown_seconds=float(self.MAX_COOLDOWN),
        )
        logger.debug("[DataSourceChain] 注册 %s: %s",
                     category, [s.name for s in sources])

    def fetch(self, category: str, **kwargs) -> Any:
        """按优先级链依次尝试获取数据。

        Returns:
            第一个成功的数据源返回的结果

        Raises:
            AllSourcesFailedError: 所有源均失败
        """
        sources = self._chains.get(category, [])
        if not sources:
            raise AllSourcesFailedError(category, ["未注册任何数据源"])

        errors: List[str] = []
        breaker = self._breakers.for_datatype(category)

        for src in sources:
            if not src.enabled:
                continue

            if not breaker.is_available(src.name):
                logger.debug("[DataSourceChain] 跳过 %s (冷却中)", src.name)
                continue

            try:
                result = src.fetch(**kwargs)
                breaker.record_success(src.name)
                return result
            except Exception as exc:
                err_msg = f"{src.name}: {exc}"
                errors.append(err_msg)
                breaker.record_failure(src.name, exc)
                logger.warning("[DataSourceChain] %s 失败: %s, 尝试下一个",
                               src.name, exc)

        raise AllSourcesFailedError(category, errors)

    def get_health_report(self) -> Dict[str, Dict[str, Any]]:
        """返回所有数据源的健康状态 (调试/监控用)"""
        report: Dict[str, Dict[str, Any]] = {}
        breaker_reports = self._breakers.get_health_report()
        for category, source_names in self._registered.items():
            states = breaker_reports.get(category, {})
            names = list(dict.fromkeys([*source_names, *states.keys()]))
            for source in names:
                key = f"{category}:{source}"
                state = states.get(source)
                if state is None:
                    report[key] = {
                        "healthy": True,
                        "fail_count": 0,
                        "permanent_skip": False,
                        "last_error": "",
                    }
                    continue
                report[key] = {
                    "healthy": state["state"] == CircuitBreaker.CLOSED and not state["permanent"],
                    "fail_count": state["failures"],
                    "permanent_skip": state["permanent"],
                    "last_error": state["last_error"] or "",
                }
        return report

    def reset(self, category: Optional[str] = None) -> None:
        """重置健康状态 (用于配置变更后)"""
        if category is None:
            self._breakers.reset()
        else:
            self._breakers.reset(datatype=category)
