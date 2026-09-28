# -*- coding: utf-8 -*-
"""
===================================
FastAPI 应用工厂模块
===================================

职责：
1. 创建和配置 FastAPI 应用实例
2. 配置 CORS 中间件
3. 注册路由和异常处理器
4. 托管前端静态文件（生产模式）

使用方式：
    from api.app import create_app
    app = create_app()
"""

import mimetypes
import os
import logging
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse

from fastapi import WebSocket as FastAPIWebSocket

from api.v1 import api_v1_router
from api.middlewares.auth import add_auth_middleware
from api.middlewares.error_handler import add_error_handlers
from api.middlewares.rate_limit import add_rate_limit_middleware
from api.middlewares.rest_tracker import RestClientTracker, RestClientTrackerMiddleware
from api.v1.schemas.common import HealthResponse
from src.services.system_config_service import SystemConfigService
from src.services.realtime_ws import RealtimeWSRelay
from src.scheduler import Scheduler
# 注册 ORM 模型，确保 Base.metadata.create_all() 能创建 accounts 等表
import src.models.accounts  # noqa: F401
import src.models.user_profile  # noqa: F401 — Phase D.3: UserProfile 表
import src.models.decision_feedback  # noqa: F401 — Phase D.5: DecisionFeedback 表
import src.models.proactive_message  # noqa: F401 — Phase E: ProactiveMessage 表

logger = logging.getLogger(__name__)


@asynccontextmanager
async def app_lifespan(app: FastAPI):
    """Initialize and release shared services for the app lifecycle."""
    from src.services.download_engine import start_download_engine, stop_download_engine
    from src.services.db_write_queue import get_db_write_queue

    app.state.system_config_service = SystemConfigService()

    write_queue = get_db_write_queue()
    await write_queue.start()

    scheduler = _build_scheduler()
    scheduler.run_in_background(run_catchup=True)
    app.state.scheduler = scheduler

    ws_relay = RealtimeWSRelay()
    ws_relay.start_candle_flush_loop()
    ws_relay.start_subscription_eviction_loop()
    app.state.ws_relay = ws_relay

    await start_download_engine()

    # Phase E.2: 启动主动分析器（订阅异动事件 → 轻量 AI 分析）
    from src.services.proactive_analyzer import get_proactive_analyzer
    proactive_analyzer = get_proactive_analyzer()
    if proactive_analyzer is not None:
        proactive_analyzer.start()
        app.state.proactive_analyzer = proactive_analyzer
        logger.info("[App] 主动分析器已启动")
    try:
        yield
    finally:
        await stop_download_engine()
        await ws_relay.stop_candle_flush_loop()
        await ws_relay.stop_subscription_eviction_loop()
        scheduler.stop()
        if hasattr(app.state, "proactive_analyzer"):
            app.state.proactive_analyzer.stop()
            delattr(app.state, "proactive_analyzer")
        await write_queue.stop()
        if hasattr(app.state, "system_config_service"):
            delattr(app.state, "system_config_service")


def _build_scheduler() -> Scheduler:
    from src.services.market_collector import get_market_collector
    from src.services.symbol_list_service import get_symbol_list_service
    from src.services.cache_maintenance import get_cache_maintenance

    scheduler = Scheduler()
    collector = get_market_collector()

    def cn_stock_daily():
        collector.collect_cn_stock()
        collector.archive_daily_from_snapshot("cn_stock")

    def hk_stock_daily():
        collector.collect_hk_stock()
        collector.archive_daily_from_snapshot("hk_stock")

    def us_stock_daily():
        collector.collect_us_stock()
        collector.archive_daily_from_snapshot("us_stock")

    def crypto_daily():
        collector.collect_crypto()
        collector.archive_daily_from_snapshot("crypto")

    def refresh_symbol_lists():
        svc = get_symbol_list_service()
        for mkt in ("cn_stock", "cn_etf", "hk_stock", "us_stock", "crypto"):
            try:
                svc.get_symbols(mkt, force_refresh=True)
            except Exception:
                pass

    def run_maintenance():
        get_cache_maintenance().run_full_cleanup()

    def nightly_gap_reconcile():
        # 已收盘市场（A股/港股，CST 02:00 时均已收盘）的日线幂等补全，
        # 作为各市场 daily 任务「运行但失败」的兜底；US/crypto 此刻未收线，交由其自身任务 + catch-up。
        collector.collect_cn_stock()
        collector.archive_daily_from_snapshot("cn_stock")
        collector.collect_cn_etf()
        collector.archive_daily_from_snapshot("cn_etf")
        collector.collect_hk_stock()
        collector.archive_daily_from_snapshot("hk_stock")
        # 缺口观测：记录各市场日线新鲜度，供管理面板/告警参考
        try:
            report = get_cache_maintenance().get_daily_freshness()
            logger.info("[Scheduler] 夜间缺口对账 - 日线新鲜度: %s", report)
        except Exception as e:
            logger.warning("[Scheduler] 夜间缺口对账新鲜度统计失败: %s", e)

    def run_backup():
        import subprocess
        from src.config import default_database_path
        db_path = os.environ.get("DATABASE_PATH") or default_database_path()
        repo_root = Path(__file__).resolve().parent.parent.parent
        script = repo_root / "deploy" / "backup_db.sh"
        if not script.exists():
            logger.warning("[Scheduler] backup_db.sh not found, skipping backup")
            return
        try:
            result = subprocess.run(
                ["bash", str(script)],
                capture_output=True,
                text=True,
                timeout=300,
                env={**os.environ, "DATABASE_PATH": db_path},
            )
            if result.returncode != 0:
                logger.error("[Scheduler] Backup failed: %s", result.stderr.strip())
            else:
                logger.info("[Scheduler] Backup completed: %s", result.stdout.strip())
        except subprocess.TimeoutExpired:
            logger.error("[Scheduler] Backup timed out after 300s")
        except Exception as e:
            logger.error("[Scheduler] Backup error: %s", e)

    def verify_decisions():
        """Phase D.1: 回看已到期决策的实际收益并更新验证字段。"""
        from src.services.decision_tracker import DecisionTracker

        tracker = DecisionTracker()
        return tracker.verify_pending_decisions()

    def anomaly_scan():
        """Phase E.1: 异动监控引擎 — 扫描自选+持仓。"""
        from src.services.anomaly_monitor import run_anomaly_scan
        return run_anomaly_scan()

    def opportunity_scan():
        """Phase E.3: 盘后机会扫描 — 全市场筛选 → top N 深度分析。"""
        from src.services.opportunity_scanner import run_opportunity_scan
        return run_opportunity_scan()

    scheduler.add_named_daily_task("cn_stock_daily", "15:30", cn_stock_daily)
    scheduler.add_named_daily_task("hk_stock_daily", "16:30", hk_stock_daily)
    scheduler.add_named_daily_task("us_stock_daily", "06:00", us_stock_daily)
    scheduler.add_named_daily_task("crypto_daily", "08:10", crypto_daily)
    scheduler.add_named_daily_task("symbol_list_refresh", "07:00", refresh_symbol_lists)
    scheduler.add_named_daily_task("nightly_gap_reconcile", "02:00", nightly_gap_reconcile)
    scheduler.add_named_daily_task("db_maintenance", "03:30", run_maintenance)
    scheduler.add_named_daily_task("db_backup", "03:00", run_backup)
    scheduler.add_named_daily_task("decision_verification", "04:00", verify_decisions)

    # Phase E.1: 异动监控后台任务（按配置间隔轮询，仅在启用时生效）
    from src.config import get_config as _get_cfg
    _cfg = _get_cfg()
    if getattr(_cfg, "agent_anomaly_monitor_enabled", False):
        _interval_min = getattr(_cfg, "agent_anomaly_scan_interval_minutes", 5)
        scheduler.add_background_task(
            anomaly_scan,
            interval_seconds=max(30, _interval_min * 60),
            run_immediately=False,
            name="anomaly_scan",
        )
        logger.info(
            "[Scheduler] 异动监控后台任务已注册 (间隔 %d 分钟)", _interval_min
        )

    # Phase E.3: 盘后机会扫描（命名每日任务，仅在启用时生效）
    if getattr(_cfg, "agent_opportunity_scan_enabled", False):
        _scan_time = getattr(_cfg, "agent_opportunity_scan_time", "18:30")
        scheduler.add_named_daily_task(
            "opportunity_scan",
            _scan_time,
            opportunity_scan,
            run_catchup_on_start=True,
        )
        logger.info(
            "[Scheduler] 机会扫描任务已注册 @ %s (top_n=%d)",
            _scan_time,
            getattr(_cfg, "agent_opportunity_scan_top_n", 10),
        )

    return scheduler


def create_app(static_dir: Optional[Path] = None) -> FastAPI:
    """
    创建并配置 FastAPI 应用实例
    
    Args:
        static_dir: 静态文件目录路径（可选，默认为项目根目录下的 static）
        
    Returns:
        配置完成的 FastAPI 应用实例
    """
    # 默认静态文件目录
    if static_dir is None:
        static_dir = Path(__file__).parent.parent / "static"
    
    # 创建 FastAPI 实例
    app = FastAPI(
        title="Daily Stock Analysis API",
        description=(
            "A股/港股/美股自选股智能分析系统 API\n\n"
            "## 功能模块\n"
            "- 股票分析：触发 AI 智能分析\n"
            "- 历史记录：查询历史分析报告\n"
            "- 股票数据：获取行情数据\n\n"
            "## 认证方式\n"
            "支持可选的运行时认证（通过 WebUI 设置页面启用/关闭）"
        ),
        version="1.0.0",
        lifespan=app_lifespan,
    )
    
    # ============================================================
    # CORS 配置
    # ============================================================
    
    allowed_origins = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]
    
    # 从环境变量添加额外的允许来源
    extra_origins = os.environ.get("CORS_ORIGINS", "")
    if extra_origins:
        allowed_origins.extend([o.strip() for o in extra_origins.split(",") if o.strip()])
    
    # 允许所有来源（开发/演示用）
    allow_all_origins = os.environ.get("CORS_ALLOW_ALL", "").lower() == "true"
    allow_credentials = not allow_all_origins
    if allow_all_origins:
        allowed_origins = ["*"]
    
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=allow_credentials,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    add_rate_limit_middleware(app)
    add_auth_middleware(app)
    app.state.rest_client_tracker = RestClientTracker(max_entries=500)
    app.add_middleware(RestClientTrackerMiddleware, tracker=app.state.rest_client_tracker)
    
    # ============================================================
    # 注册路由
    # ============================================================
    
    app.include_router(api_v1_router)
    add_error_handlers(app)

    # ============================================================
    # WebSocket 实时行情中继
    # ============================================================

    _ws_relay = RealtimeWSRelay()

    @app.websocket("/ws/market")
    async def ws_market_endpoint(ws: FastAPIWebSocket):
        """WebSocket 实时行情推送 (前端连接入口)"""
        await _ws_relay.handle_client(ws)

    @app.get(
        "/api/ws/status",
        tags=["WebSocket"],
        summary="WebSocket 中继状态",
    )
    async def ws_status():
        """获取 WebSocket 中继服务状态"""
        return _ws_relay.get_status()
    
    # ============================================================
    # 根路由和健康检查
    # ============================================================
    
    has_frontend = static_dir.exists() and (static_dir / "index.html").exists()
    
    if has_frontend:
        @app.get("/", include_in_schema=False)
        async def root():
            """根路由 - 返回前端页面"""
            return FileResponse(static_dir / "index.html")
    else:
        _FRONTEND_NOT_BUILT_HTML = """<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSA - Frontend Not Built</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{min-height:100vh;display:flex;align-items:center;justify-content:center;
       background:#0a0e17;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,monospace}
  .card{max-width:580px;padding:2.5rem;border:1px solid #1e293b;border-radius:12px;background:#111827}
  h1{font-size:1.25rem;color:#38bdf8;margin-bottom:.75rem}
  p{font-size:.9rem;line-height:1.7;color:#94a3b8;margin-bottom:.5rem}
  code{background:#1e293b;padding:2px 8px;border-radius:4px;font-size:.85rem;color:#67e8f9}
  .hint{margin-top:1.25rem;padding:.75rem 1rem;border-left:3px solid #f59e0b;background:#1c1917;border-radius:0 6px 6px 0}
  .hint p{color:#fbbf24;margin:0}
  a{color:#38bdf8;text-decoration:none}
  a:hover{text-decoration:underline}
  .status{margin-top:1rem;font-size:.8rem;color:#475569}
</style></head><body><div class="card">
<h1>&#9888;&#65039; Frontend Not Built</h1>
<p>API is running, but the Web UI has not been built yet.</p>
<p>Build the frontend first:</p>
<p><code>cd apps/dsa-web &amp;&amp; npm install &amp;&amp; npm run build</code></p>
<p>Or start with auto-build:</p>
<p><code>python main.py --serve-only</code></p>
<div class="hint"><p>If you only need the API, visit <a href="/docs">/docs</a> for the interactive API documentation.</p></div>
<p class="status">API Version 1.0.0 &bull; <a href="/api/health">/api/health</a></p>
</div></body></html>"""

        @app.get("/", include_in_schema=False)
        async def root():
            """根路由 - 前端未构建时返回引导页面"""
            return HTMLResponse(content=_FRONTEND_NOT_BUILT_HTML)
    
    @app.get(
        "/api/health",
        response_model=HealthResponse,
        tags=["Health"],
        summary="健康检查",
        description="用于负载均衡器或监控系统检查服务状态"
    )
    async def health_check() -> HealthResponse:
        """健康检查接口"""
        return HealthResponse(
            status="ok",
            timestamp=datetime.now().isoformat()
        )
    
    # ============================================================
    # 静态文件托管（前端 SPA）
    # ============================================================
    
    if has_frontend:
        # 挂载静态资源目录
        assets_dir = static_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")
        
        # SPA 路由回退
        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(request: Request, full_path: str):
            """SPA 路由回退 - 非 API 路由返回 index.html"""
            if full_path == "api" or full_path.startswith("api/"):
                return JSONResponse(
                    status_code=404,
                    content={"error": "not_found", "message": f"API endpoint /{full_path} not found"}
                )
            
            file_path = static_dir / full_path
            if file_path.exists() and file_path.is_file():
                # Issue #520: Explicitly resolve MIME type to avoid
                # browsers rejecting JS modules served as text/plain.
                content_type, _ = mimetypes.guess_type(str(file_path))
                return FileResponse(file_path, media_type=content_type)
            
            return FileResponse(static_dir / "index.html")
    
    return app


# 默认应用实例（供 uvicorn 直接使用）
app = create_app()
