"""#68 — Reports (admin and superadmin only)."""

import re
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from auth.dependencies import get_current_user
from auth.roles import require_admin
from db.supabase_client import get_supabase
from models.booking import BookingStatus, ServiceReason
from services.booking_report import (
    ReportFilters,
    build_report,
    generate_report_pdf,
    generate_report_xlsx,
    report_filename,
    report_preview,
)
from services.invoices import pdf_response_headers

router = APIRouter()

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _check_date(value: Optional[str], name: str) -> Optional[str]:
    if value and not _DATE_RE.match(value):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{name} must be YYYY-MM-DD")
    return value or None


@router.get("/bookings")
async def bookings_report(
    format: Literal["xlsx", "pdf", "json"] = Query("xlsx"),
    layout: Literal["detail", "daily"] = Query("detail"),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    booking_status: Optional[List[BookingStatus]] = Query(None, alias="status"),
    owner_id: Optional[List[str]] = Query(None),
    prm_id: Optional[List[str]] = Query(None),
    reason: Optional[List[ServiceReason]] = Query(None),
    payment_method: Optional[Literal["single", "voucher"]] = Query(None),
    user: dict = Depends(get_current_user),
):
    """Bookings report.

    `layout=detail`: every booking plus a summary per service user.
    `layout=daily`: day sheet for daily tasks (grouped by day, without
    cancelled bookings unless a status is given).
    `format=json` returns only the totals (preview); `xlsx` and `pdf` return
    the file. Demo bookings are included only when the admin has demo mode on,
    as in the bookings list.
    """
    require_admin(user)
    date_from = _check_date(date_from, "date_from")
    date_to = _check_date(date_to, "date_to")
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "date_from must be before date_to")

    filters = ReportFilters(
        date_from=date_from,
        date_to=date_to,
        statuses=list(booking_status or []),
        owner_ids=list(owner_id or []),
        prm_ids=list(prm_id or []),
        reasons=list(reason or []),
        payment_method=payment_method,
        demo=bool(user.get("demo_mode_active", False)),
    )
    report = build_report(get_supabase(), filters, layout)

    if format == "json":
        return report_preview(report)
    if format == "pdf":
        return Response(
            content=generate_report_pdf(report),
            media_type="application/pdf",
            headers=pdf_response_headers(report_filename(report, "pdf")),
        )
    return Response(
        content=generate_report_xlsx(report),
        media_type=_XLSX,
        headers=pdf_response_headers(report_filename(report, "xlsx")),
    )
