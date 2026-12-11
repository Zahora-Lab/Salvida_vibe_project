"""Vouchers (bonos) assigned to responsible users — issue #71.

Admins assign and cancel vouchers; owners can see their own vouchers, balance
and movements. Consumption and refunds happen through the bookings router.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth.dependencies import get_current_user
from auth.roles import require_admin
from db.supabase_client import get_supabase
from models.voucher import Voucher, VoucherAssign, VoucherBalance, VoucherMovement, VoucherNote
from services.invoices import issue_voucher_invoice_safely
from services.vouchers import call_voucher_rpc, owner_vouchers, row_to_voucher

router = APIRouter()


def _resolve_owner(owner_id: Optional[str], user: dict) -> str:
    """Admins may look at any owner; everyone else only at themselves."""
    if owner_id and owner_id != user["sub"]:
        require_admin(user)
        return owner_id
    return user["sub"]


def _full_name(profile: Optional[dict]) -> Optional[str]:
    if not profile:
        return None
    name = " ".join(x for x in [profile.get("first_name") or "", profile.get("last_name") or ""] if x).strip()
    return name or None


# ---------------------------------------------------------------------------
# GET /api/vouchers?owner_id=
# All vouchers of an owner, newest first.
# ---------------------------------------------------------------------------
@router.get("", response_model=list[Voucher])
def list_vouchers(
    owner_id: Optional[str] = Query(None, description="Admin only: another owner"),
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    return owner_vouchers(supabase, _resolve_owner(owner_id, user))


# ---------------------------------------------------------------------------
# GET /api/vouchers/balance?owner_id=
# Services left to pay bookings with, and the voucher they come from.
# ---------------------------------------------------------------------------
@router.get("/balance", response_model=VoucherBalance)
def get_balance(
    owner_id: Optional[str] = Query(None, description="Admin only: another owner"),
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    target = _resolve_owner(owner_id, user)
    usable = [v for v in owner_vouchers(supabase, target) if v.is_active]
    usable.sort(key=lambda v: v.created_at)  # the oldest one is consumed first
    return VoucherBalance(
        owner_id=target,
        services_remaining=sum(v.services_remaining for v in usable),
        voucher=usable[0] if usable else None,
    )


# ---------------------------------------------------------------------------
# POST /api/vouchers  (admin) — assign a voucher type to an owner
# ---------------------------------------------------------------------------
@router.post("", response_model=Voucher, status_code=status.HTTP_201_CREATED)
def assign_voucher(body: VoucherAssign, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()

    owner = supabase.table("profiles").select("id").eq("id", body.owner_id).limit(1).execute()
    if not owner.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Owner not found")

    row = call_voucher_rpc(supabase, "assign_voucher", {
        "p_owner_id": body.owner_id,
        "p_voucher_type_id": body.voucher_type_id,
        "p_actor_id": user["sub"],
        "p_notes": body.notes,
    })
    # #70: the voucher purchase is invoiced when the voucher is assigned.
    issue_voucher_invoice_safely(supabase, str(row["id"]), user["sub"])
    return row_to_voucher(row)


# ---------------------------------------------------------------------------
# POST /api/vouchers/{id}/cancel  (admin) — e.g. assigned by mistake
# ---------------------------------------------------------------------------
@router.post("/{voucher_id}/cancel", response_model=Voucher)
def cancel_voucher(voucher_id: str, body: VoucherNote, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    row = call_voucher_rpc(supabase, "cancel_voucher", {
        "p_voucher_id": voucher_id,
        "p_actor_id": user["sub"],
        "p_note": body.note,
    })
    return row_to_voucher(row)


# ---------------------------------------------------------------------------
# GET /api/vouchers/{id}/movements — audit log of a voucher
# ---------------------------------------------------------------------------
@router.get("/{voucher_id}/movements", response_model=list[VoucherMovement])
def list_movements(voucher_id: str, user: dict = Depends(get_current_user)):
    supabase = get_supabase()
    voucher = supabase.table("vouchers").select("owner_id").eq("id", voucher_id).limit(1).execute()
    if not voucher.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voucher not found")
    _resolve_owner(voucher.data[0]["owner_id"], user)

    result = (
        supabase.table("voucher_movements")
        .select("*, bookings(date, prms(name)), profiles!voucher_movements_created_by_fkey(first_name, last_name)")
        .eq("voucher_id", voucher_id)
        .order("created_at", desc=True)
        .execute()
    )
    movements = []
    for row in result.data or []:
        booking = row.get("bookings") or {}
        prm = booking.get("prms") or {}
        movements.append(VoucherMovement(
            id=str(row["id"]),
            voucher_id=str(row["voucher_id"]),
            kind=row["kind"],
            units=row["units"],
            note=row.get("note"),
            booking_id=str(row["booking_id"]) if row.get("booking_id") else None,
            booking_date=str(booking["date"]) if booking.get("date") else None,
            prm_name=prm.get("name"),
            created_by_name=_full_name(row.get("profiles")),
            created_at=str(row["created_at"]),
        ))
    return movements
