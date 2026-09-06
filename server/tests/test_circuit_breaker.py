# -*- coding: utf-8 -*-
"""
统一熔断器（data_provider/circuit_breaker.py）单元测试。

覆盖：三态流转、指数退避冷却曲线、401/403 永久跳过、
半开探测超时重新武装、注册表 (source, datatype) 维度隔离。
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from data_provider.circuit_breaker import CircuitBreaker
from data_provider.circuit_breaker_registry import (
    CircuitBreakerRegistry,
    get_circuit_breaker_registry,
)
from src.errors import AuthFailedError, RateLimitedError


class FakeClock:
    """可控时钟：monkeypatch 替换 time.time。"""

    def __init__(self, start: float = 1_700_000_000.0):
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture()
def clock(monkeypatch):
    c = FakeClock()
    monkeypatch.setattr("time.time", c)
    return c


class FakeHttpError(Exception):
    """鸭子类型模拟带 status_code 的 HTTP 异常（requests/httpx 风格）。"""

    def __init__(self, status_code: int, message: str = "http error"):
        super().__init__(message)
        self.status_code = status_code


# ------------------------------------------------------------------
# 三态状态机
# ------------------------------------------------------------------

class TestThreeStateMachine:
    def test_closed_until_threshold_then_open(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=3)
        cb.record_failure("src_a")
        cb.record_failure("src_a")
        assert cb.is_available("src_a") is True  # 未达阈值仍放行
        cb.record_failure("src_a")  # 第 3 次 → OPEN
        assert cb.is_available("src_a") is False

    def test_open_blocks_then_half_open_after_cooldown(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=1, base_cooldown_seconds=2.0)
        cb.record_failure("src_a")
        assert cb.is_available("src_a") is False

        clock.advance(2.0)
        assert cb.is_available("src_a") is True  # 冷却到期 → 半开放行
        assert cb.get_status()["src_a"] == CircuitBreaker.HALF_OPEN

    def test_half_open_success_recovers_fully(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=1)
        cb.record_failure("src_a")
        clock.advance(10.0)
        assert cb.is_available("src_a") is True
        cb.record_success("src_a")
        assert cb.get_status()["src_a"] == CircuitBreaker.CLOSED

        # 恢复后失败计数归零：单次失败不再熔断（阈值 1 需重新累计）
        cb2 = CircuitBreaker("realtime", failure_threshold=3)
        cb2.record_failure("src_a")
        cb2.record_failure("src_a")
        clock.advance(100.0)
        # 未熔断时直接放行（CLOSED）
        assert cb2.is_available("src_a") is True
        cb2.record_success("src_a")
        cb2.record_failure("src_a")
        assert cb2.is_available("src_a") is True  # 计数已归零

    def test_half_open_max_calls_limit(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=1, half_open_max_calls=1)
        cb.record_failure("src_a")
        clock.advance(10.0)
        assert cb.is_available("src_a") is True   # 第 1 个探测名额
        assert cb.is_available("src_a") is False  # 名额已用完

    def test_half_open_probe_timeout_rearms(self, clock):
        """半开名额用完且无回调，冷却再次到期后应重新允许探测（防卡死）。"""
        cb = CircuitBreaker("realtime", failure_threshold=1, base_cooldown_seconds=5.0)
        cb.record_failure("src_a")  # failures=1, cooldown=2*2^0=2s
        clock.advance(5.0)
        assert cb.is_available("src_a") is True   # 进入半开，用掉名额
        assert cb.is_available("src_a") is False  # 名额用完
        clock.advance(5.0)  # 超过当前冷却时长（2s）→ 重新武装
        assert cb.is_available("src_a") is True

    def test_record_inconclusive_only_affects_half_open(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=3)
        cb.record_inconclusive("src_a")  # CLOSED 下空操作
        assert cb.get_status()["src_a"] == CircuitBreaker.CLOSED

        cb2 = CircuitBreaker("realtime", failure_threshold=1)
        cb2.record_failure("src_a")
        clock.advance(10.0)
        assert cb2.is_available("src_a") is True  # 半开
        cb2.record_inconclusive("src_a")  # 转回 OPEN
        assert cb2.is_available("src_a") is False


# ------------------------------------------------------------------
# 指数退避冷却曲线
# ------------------------------------------------------------------

class TestExponentialBackoff:
    def test_cooldown_doubles_with_failures(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=1, base_cooldown_seconds=2.0)
        cb.record_failure("src_a")  # failures=1 → cooldown 2s
        clock.advance(1.9)
        assert cb.is_available("src_a") is False
        clock.advance(0.2)  # 累计 2.1s
        assert cb.is_available("src_a") is True   # → 半开

        cb.record_failure("src_a")  # 半开失败 → failures=2 → cooldown 4s
        clock.advance(3.9)
        assert cb.is_available("src_a") is False
        clock.advance(0.2)  # 累计 4.1s
        assert cb.is_available("src_a") is True

        cb.record_failure("src_a")  # failures=3 → cooldown 8s
        clock.advance(7.9)
        assert cb.is_available("src_a") is False
        clock.advance(0.2)
        assert cb.is_available("src_a") is True

    def test_cooldown_capped_at_max(self, clock):
        cb = CircuitBreaker(
            "realtime", failure_threshold=1, base_cooldown_seconds=2.0, max_cooldown_seconds=300.0
        )
        for _ in range(20):  # failures=20 → 2*2^19 远超上限
            cb.record_failure("src_a")
            clock.advance(1000.0)
            # 每次都让它进半开再失败，维持失败计数递增
            assert cb.is_available("src_a") is True
            cb.record_failure("src_a")

        # 上限 300s：299.9s 时仍熔断，300.1s 时放行
        clock.advance(299.9)
        assert cb.is_available("src_a") is False
        clock.advance(0.2)
        assert cb.is_available("src_a") is True

    def test_threshold_offsets_exponent(self, clock):
        """failures <= threshold 时指数为 0，冷却 = base。"""
        cb = CircuitBreaker("realtime", failure_threshold=3, base_cooldown_seconds=10.0)
        cb.record_failure("src_a")
        cb.record_failure("src_a")
        cb.record_failure("src_a")  # failures=3 = threshold → 冷却 10*2^0=10s
        clock.advance(9.9)
        assert cb.is_available("src_a") is False
        clock.advance(0.2)
        assert cb.is_available("src_a") is True


# ------------------------------------------------------------------
# 401/403 永久跳过
# ------------------------------------------------------------------

class TestPermanentSkip:
    def test_http_403_exception_triggers_permanent_skip(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=3)
        cb.record_failure("src_a", FakeHttpError(403, "Forbidden"))
        # 一次即永久（不等阈值）
        assert cb.is_available("src_a") is False
        clock.advance(99999.0)
        assert cb.is_available("src_a") is False
        assert cb.get_status()["src_a"] == "open(permanent)"

    def test_http_401_exception_triggers_permanent_skip(self, clock):
        cb = CircuitBreaker("realtime")
        cb.record_failure("src_a", FakeHttpError(401, "Unauthorized"))
        clock.advance(99999.0)
        assert cb.is_available("src_a") is False

    def test_auth_failed_error_instance_directly(self, clock):
        cb = CircuitBreaker("realtime")
        cb.record_failure("src_a", AuthFailedError("key expired", source="src_a"))
        clock.advance(99999.0)
        assert cb.is_available("src_a") is False

    def test_permanent_skip_recovers_on_reset(self, clock):
        cb = CircuitBreaker("realtime")
        cb.record_failure("src_a", FakeHttpError(403))
        assert cb.is_available("src_a") is False
        cb.reset("src_a")
        assert cb.is_available("src_a") is True

    def test_normal_exception_does_not_permanent_skip(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=1)
        cb.record_failure("src_a", ConnectionError("conn reset"))
        assert cb.is_available("src_a") is False  # 熔断
        clock.advance(10.0)  # 冷却到期后仍可恢复
        assert cb.is_available("src_a") is True
        assert "(permanent)" not in cb.get_status()["src_a"]

    def test_rate_limited_counts_as_normal_failure(self, clock):
        cb = CircuitBreaker("realtime", failure_threshold=2)
        cb.record_failure("src_a", RateLimitedError("429"))
        assert cb.is_available("src_a") is True  # 计 1 次，未到阈值
        cb.record_failure("src_a", RateLimitedError("429"))
        assert cb.is_available("src_a") is False  # 熔断但非永久
        clock.advance(10.0)
        assert cb.is_available("src_a") is True

    def test_str_error_compatible_path(self, clock):
        """旧调用方传字符串错误：仅计数，不触发永久跳过。"""
        cb = CircuitBreaker("realtime", failure_threshold=2)
        cb.record_failure("src_a", "some error text with 403 inside")  # 字符串不分类
        cb.record_failure("src_a", "boom")
        assert cb.is_available("src_a") is False
        clock.advance(10.0)
        assert cb.is_available("src_a") is True  # 冷却后可恢复（非永久）


# ------------------------------------------------------------------
# 注册表
# ------------------------------------------------------------------

class TestRegistry:
    def test_source_datatype_isolation(self, clock):
        reg = CircuitBreakerRegistry()
        reg.configure("realtime", failure_threshold=1)
        reg.configure("chip", failure_threshold=2)

        reg.record_failure("akshare", "realtime")
        assert reg.is_available("akshare", "realtime") is False  # 阈值 1 → 熔断
        assert reg.is_available("akshare", "chip") is True       # 另一 datatype 不受影响

        reg.record_failure("akshare", "chip")
        assert reg.is_available("akshare", "chip") is True       # 阈值 2，第 1 次仍放行
        reg.record_failure("akshare", "chip")
        assert reg.is_available("akshare", "chip") is False

    def test_preset_configs(self):
        reg = CircuitBreakerRegistry()
        realtime = reg.for_datatype("realtime")
        chip = reg.for_datatype("chip")
        assert realtime.failure_threshold == 3
        assert chip.failure_threshold == 2

    def test_for_datatype_lazy_default(self):
        reg = CircuitBreakerRegistry()
        breaker = reg.for_datatype("kline")
        assert breaker.datatype == "kline"
        assert breaker.failure_threshold == 3
        assert reg.for_datatype("kline") is breaker  # 幂等

    def test_configure_updates_existing_breaker(self):
        reg = CircuitBreakerRegistry()
        b1 = reg.for_datatype("realtime")
        b2 = reg.configure("realtime", failure_threshold=5)
        assert b1 is b2
        assert b1.failure_threshold == 5

    def test_health_report(self, clock):
        reg = CircuitBreakerRegistry()
        reg.configure("realtime", failure_threshold=1)
        reg.record_failure("akshare", "realtime", "boom")
        reg.record_failure("tickflow", "realtime", FakeHttpError(403))

        report = reg.get_health_report()
        assert report["realtime"]["akshare"]["state"] == "open"
        assert report["realtime"]["akshare"]["permanent"] is False
        assert report["realtime"]["tickflow"]["permanent"] is True
        assert report["realtime"]["tickflow"]["cooldown_s"] > 0

    def test_reset_combinations(self, clock):
        reg = CircuitBreakerRegistry()
        reg.configure("realtime", failure_threshold=1)
        reg.configure("chip", failure_threshold=1)
        reg.record_failure("a", "realtime")
        reg.record_failure("a", "chip")
        reg.record_failure("b", "chip")

        reg.reset("a", "chip")  # 只清 chip 的 a
        assert reg.is_available("a", "chip") is True
        assert reg.is_available("b", "chip") is False
        assert reg.is_available("a", "realtime") is False

        reg.reset(datatype="realtime")  # 清整个 realtime
        assert reg.is_available("a", "realtime") is True

        reg.reset()  # 全清
        assert reg.is_available("b", "chip") is True

    def test_global_registry_singleton(self):
        assert get_circuit_breaker_registry() is get_circuit_breaker_registry()
