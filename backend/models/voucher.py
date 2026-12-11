from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

PaymentMethod = Literal["single", "voucher"]
VoucherMovementKind = Literal["assign", "consume", "refund", "cancel"]

NOTE_MAX_LENGTH = 500


def _clean_note(v: Optional[str]) -> Optional[str]:
    if v is None:
        return None
    v = v.strip()
    if len(v) > NOTE_MAX_LENGTH:
        raise ValueError(f"note must be at most {NOTE_MAX_LENGTH} characters")
    return v or None


class Voucher(BaseModel):
    id: str
    owner_id: str
    voucher_type_id: str
    name: str
    services_total: int
    services_used: int
    services_remaining: int
    price_cents: int
    currency: str
    notes: Optional[str] = None
    # True while it isn't cancelled and has services left.
    is_active: bool
    cancelled_at: Optional[str] = None
    created_at: str


class VoucherBalance(BaseModel):
    """What the booking form needs: can this owner pay with a voucher?"""
    owner_id: str
    services_remaining: int
    voucher: Optional[Voucher] = None


class VoucherMovement(BaseModel):
    id: str
    voucher_id: str
    kind: VoucherMovementKind
    units: int
    note: Optional[str] = None
    booking_id: Optional[str] = None
    booking_date: Optional[str] = None
    prm_name: Optional[str] = None
    created_by_name: Optional[str] = None
    created_at: str


class VoucherAssign(BaseModel):
    owner_id: str
    voucher_type_id: str
    notes: Optional[str] = Field(default=None)

    @field_validator("notes")
    @classmethod
    def validate_notes(cls, v: Optional[str]) -> Optional[str]:
        return _clean_note(v)


class VoucherNote(BaseModel):
    note: Optional[str] = None

    @field_validator("note")
    @classmethod
    def validate_note(cls, v: Optional[str]) -> Optional[str]:
        return _clean_note(v)
