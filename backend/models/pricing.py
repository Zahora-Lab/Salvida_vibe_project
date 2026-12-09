from typing import Optional

from pydantic import BaseModel, Field, field_validator, model_validator

# Upper bound to catch typos (e.g. euros typed as cents x100): 100.000 €.
MAX_AMOUNT_CENTS = 10_000_000
VOUCHER_NAME_MAX_LENGTH = 80


class UnitPrice(BaseModel):
    amount_cents: int
    currency: str
    valid_from: str


class UnitPriceUpdate(BaseModel):
    amount_cents: int = Field(gt=0, le=MAX_AMOUNT_CENTS)


class VoucherType(BaseModel):
    id: str
    name: str
    services_count: int
    price_cents: Optional[int] = None
    currency: str
    is_active: bool
    sort_order: int


def _clean_name(v: Optional[str]) -> Optional[str]:
    if v is None:
        return None
    v = v.strip()
    if not v:
        raise ValueError("name must not be empty")
    if len(v) > VOUCHER_NAME_MAX_LENGTH:
        raise ValueError(f"name must be at most {VOUCHER_NAME_MAX_LENGTH} characters")
    return v


class VoucherTypeCreate(BaseModel):
    name: str
    services_count: int = Field(gt=0, le=1000)
    price_cents: Optional[int] = Field(default=None, gt=0, le=MAX_AMOUNT_CENTS)
    is_active: bool = False
    sort_order: int = 0

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        return _clean_name(v)  # type: ignore[return-value]

    @model_validator(mode="after")
    def active_needs_price(self) -> "VoucherTypeCreate":
        if self.is_active and self.price_cents is None:
            raise ValueError("an active voucher type needs a price")
        return self


class VoucherTypeUpdate(BaseModel):
    name: Optional[str] = None
    services_count: Optional[int] = Field(default=None, gt=0, le=1000)
    price_cents: Optional[int] = Field(default=None, gt=0, le=MAX_AMOUNT_CENTS)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        return _clean_name(v)


class Pricing(BaseModel):
    unit_price: Optional[UnitPrice] = None
    voucher_types: list[VoucherType]
