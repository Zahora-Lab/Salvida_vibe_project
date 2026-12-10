from fastapi import APIRouter, Depends, HTTPException, Response, status
from postgrest import APIError as PostgrestAPIError

from auth.dependencies import get_current_user
from auth.roles import is_admin, require_admin
from db.supabase_client import get_supabase
from models.pricing import (
    Pricing,
    UnitPrice,
    UnitPriceUpdate,
    VoucherType,
    VoucherTypeCreate,
    VoucherTypeUpdate,
)
from services.pricing import get_current_unit_price

router = APIRouter()

DEFAULT_CURRENCY = "EUR"
# Postgres foreign_key_violation: the row is still referenced elsewhere.
FK_VIOLATION = "23503"
# Postgres invalid_text_representation: e.g. an id that is not a UUID.
INVALID_TEXT_REPRESENTATION = "22P02"


def _row_to_voucher_type(row: dict) -> VoucherType:
    return VoucherType(
        id=str(row["id"]),
        name=row["name"],
        services_count=row["services_count"],
        price_cents=row.get("price_cents"),
        currency=row.get("currency") or DEFAULT_CURRENCY,
        is_active=row.get("is_active", False),
        sort_order=row.get("sort_order", 0),
    )


# ---------------------------------------------------------------------------
# GET /api/pricing
# Any authenticated user: current unit price + voucher catalogue.
# Non-admins only see active voucher types.
# ---------------------------------------------------------------------------
@router.get("", response_model=Pricing)
def get_pricing(user: dict = Depends(get_current_user)):
    supabase = get_supabase()
    query = supabase.table("voucher_types").select("*")
    if not is_admin(user):
        query = query.eq("is_active", True)
    vouchers = query.order("sort_order").order("services_count").execute()
    return Pricing(
        unit_price=get_current_unit_price(supabase),
        voucher_types=[_row_to_voucher_type(r) for r in vouchers.data],
    )


# ---------------------------------------------------------------------------
# PUT /api/pricing/unit-price  (admin)
# Inserts a new price row; previous prices are kept as history and bookings
# keep the price frozen at their creation.
# ---------------------------------------------------------------------------
@router.put("/unit-price", response_model=UnitPrice)
def update_unit_price(body: UnitPriceUpdate, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    result = (
        supabase.table("service_prices")
        .insert({
            "amount_cents": body.amount_cents,
            "currency": DEFAULT_CURRENCY,
            "created_by": user["sub"],
        })
        .execute()
    )
    row = result.data[0]
    return UnitPrice(
        amount_cents=row["amount_cents"],
        currency=row["currency"],
        valid_from=str(row["valid_from"]),
    )


# ---------------------------------------------------------------------------
# POST /api/pricing/voucher-types  (admin)
# ---------------------------------------------------------------------------
@router.post("/voucher-types", response_model=VoucherType, status_code=status.HTTP_201_CREATED)
def create_voucher_type(body: VoucherTypeCreate, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    result = (
        supabase.table("voucher_types")
        .insert({**body.model_dump(), "currency": DEFAULT_CURRENCY})
        .execute()
    )
    return _row_to_voucher_type(result.data[0])


# ---------------------------------------------------------------------------
# PUT /api/pricing/voucher-types/{id}  (admin)
# ---------------------------------------------------------------------------
@router.put("/voucher-types/{voucher_type_id}", response_model=VoucherType)
def update_voucher_type(
    voucher_type_id: str,
    body: VoucherTypeUpdate,
    user: dict = Depends(get_current_user),
):
    require_admin(user)
    supabase = get_supabase()
    patch = body.model_dump(exclude_unset=True)
    # price_cents can't be cleared once set; ignore explicit nulls for the rest too.
    patch = {k: v for k, v in patch.items() if v is not None}
    if not patch:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update")

    current = (
        supabase.table("voucher_types")
        .select("price_cents, is_active")
        .eq("id", voucher_type_id)
        .limit(1)
        .execute()
    )
    if not current.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voucher type not found")

    will_be_active = patch.get("is_active", current.data[0].get("is_active"))
    price = patch.get("price_cents", current.data[0].get("price_cents"))
    if will_be_active and price is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An active voucher type needs a price",
        )

    result = supabase.table("voucher_types").update(patch).eq("id", voucher_type_id).execute()
    if not result.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voucher type not found")
    return _row_to_voucher_type(result.data[0])


# ---------------------------------------------------------------------------
# DELETE /api/pricing/voucher-types/{id}  (admin)
# Only voucher types that were never assigned can be deleted. Assigned
# vouchers (#71) reference voucher_types with ON DELETE RESTRICT, so Postgres
# rejects the delete and we answer 409: those types must be deactivated.
# ---------------------------------------------------------------------------
@router.delete("/voucher-types/{voucher_type_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_voucher_type(voucher_type_id: str, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    try:
        result = supabase.table("voucher_types").delete().eq("id", voucher_type_id).execute()
    except PostgrestAPIError as exc:
        if getattr(exc, "code", None) == FK_VIOLATION:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Voucher type already assigned; deactivate it instead",
            )
        if getattr(exc, "code", None) == INVALID_TEXT_REPRESENTATION:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voucher type not found")
        raise
    if not result.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voucher type not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
