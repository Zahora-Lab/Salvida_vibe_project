"""Voucher (bono) helpers shared by the vouchers and bookings routers (#71).

Balance changes are done by the Postgres functions of migration 021 so they
are atomic; this module only calls them and translates their errors.
"""
from typing import Optional

from fastapi import HTTPException, status
from postgrest import APIError as PostgrestAPIError

from models.voucher import Voucher

# Error codes raised by the SQL functions → (HTTP status, detail).
_RPC_ERRORS: dict[str, tuple[int, str]] = {
    "VOUCHER_TYPE_UNAVAILABLE": (status.HTTP_400_BAD_REQUEST, "Voucher type is not available"),
    "VOUCHER_ALREADY_ACTIVE": (status.HTTP_409_CONFLICT, "Owner already has an active voucher"),
    "NO_VOUCHER_BALANCE": (status.HTTP_409_CONFLICT, "No voucher services left"),
    "BOOKING_NOT_FOUND": (status.HTTP_404_NOT_FOUND, "Booking not found"),
    "BOOKING_ALREADY_PAID": (status.HTTP_409_CONFLICT, "Booking already charged to a voucher"),
    "BOOKING_NOT_VOUCHER": (status.HTTP_409_CONFLICT, "Booking was not paid with a voucher"),
    "BOOKING_NOT_CANCELLED": (status.HTTP_409_CONFLICT, "Booking must be cancelled first"),
    "BOOKING_ALREADY_REFUNDED": (status.HTTP_409_CONFLICT, "Service already returned to the voucher"),
    "VOUCHER_NOT_FOUND": (status.HTTP_404_NOT_FOUND, "Voucher not found"),
    "VOUCHER_ALREADY_CANCELLED": (status.HTTP_409_CONFLICT, "Voucher already cancelled"),
}

# Postgres invalid_text_representation (e.g. a malformed UUID).
_INVALID_TEXT_REPRESENTATION = "22P02"


def rpc_error_code(exc: PostgrestAPIError) -> Optional[str]:
    """Our error code if the exception was raised by one of the voucher functions."""
    message = getattr(exc, "message", None) or str(exc)
    for code in _RPC_ERRORS:
        if code in message:
            return code
    return None


def call_voucher_rpc(supabase, fn: str, params: dict) -> dict:
    """Calls a voucher SQL function and returns the voucher row it returns."""
    try:
        result = supabase.rpc(fn, params).execute()
    except PostgrestAPIError as exc:
        code = rpc_error_code(exc)
        if code:
            http_status, detail = _RPC_ERRORS[code]
            raise HTTPException(status_code=http_status, detail=detail) from exc
        if getattr(exc, "code", None) == _INVALID_TEXT_REPRESENTATION:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found") from exc
        raise
    data = result.data
    if isinstance(data, list):
        data = data[0] if data else None
    if not data:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Voucher operation failed")
    return data


def row_to_voucher(row: dict) -> Voucher:
    total = row["services_total"]
    used = row.get("services_used", 0)
    remaining = total - used
    cancelled_at = row.get("cancelled_at")
    return Voucher(
        id=str(row["id"]),
        owner_id=str(row["owner_id"]),
        voucher_type_id=str(row["voucher_type_id"]),
        name=row["name"],
        services_total=total,
        services_used=used,
        services_remaining=remaining,
        price_cents=row["price_cents"],
        currency=row.get("currency") or "EUR",
        notes=row.get("notes"),
        is_active=cancelled_at is None and remaining > 0,
        cancelled_at=str(cancelled_at) if cancelled_at else None,
        created_at=str(row["created_at"]),
    )


def owner_vouchers(supabase, owner_id: str) -> list[Voucher]:
    result = (
        supabase.table("vouchers")
        .select("*")
        .eq("owner_id", owner_id)
        .order("created_at", desc=True)
        .execute()
    )
    return [row_to_voucher(r) for r in result.data or []]
