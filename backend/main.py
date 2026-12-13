import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from config import get_settings
from routers import profile, addresses, prms, bookings, global_kpis, social_links, reviews, push_subscriptions, pricing, vouchers, invoices, reports
from scheduler import start_scheduler, stop_scheduler

logger = logging.getLogger(__name__)
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.debug:
        logger.warning(
            "⚠️  DEBUG MODE ACTIVE — JWT signature verification is disabled. "
            "DO NOT use in production."
        )
    if not settings.debug and not settings.supabase_jwt_secret:
        raise RuntimeError(
            "FATAL: supabase_jwt_secret is required when debug=False. "
            "Set it in .env or set debug=True only for local development."
        )
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(
    title="Salvida Management Portal API",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

if settings.debug:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

app.include_router(profile.router,              prefix="/api/profile",    tags=["profile"])
app.include_router(addresses.router,            prefix="/api/addresses",  tags=["addresses"])
app.include_router(prms.router,                 prefix="/api/prms",       tags=["prms"])
app.include_router(bookings.router,               prefix="/api/bookings",   tags=["bookings"])
app.include_router(push_subscriptions.router,   prefix="/api/push",       tags=["push"])
app.include_router(pricing.router,              prefix="/api/pricing",    tags=["pricing"])
app.include_router(vouchers.router,             prefix="/api/vouchers",   tags=["vouchers"])
app.include_router(invoices.router,             prefix="/api/invoices",   tags=["invoices"])
app.include_router(invoices.billing_router,     prefix="/api/billing",    tags=["billing"])
app.include_router(reports.router,              prefix="/api/reports",    tags=["reports"])
app.include_router(global_kpis.router,   prefix="/globalKpis",     tags=["landing"])
app.include_router(social_links.router, prefix="/api/social-links", tags=["landing"])
app.include_router(reviews.router,      prefix="/api/reviews",      tags=["landing"])


@app.get("/health", tags=["health"])
def health_check():
    return {"status": "ok", "service": "salvida-api"}


# #116: same as /health, for the app's warm-up call. Ad blockers (e.g. Brave
# Shields) block third-party requests to paths that look like telemetry such
# as /health; /health stays for external monitors (cron-job.org).
@app.get("/api/warmup", tags=["health"])
def warmup():
    return {"status": "ok"}
