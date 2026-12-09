from datetime import datetime, timezone
from typing import Optional

from models.pricing import UnitPrice


def get_current_unit_price(supabase) -> Optional[UnitPrice]:
    """Latest unit price already in force, or None if none has been configured."""
    now = datetime.now(timezone.utc).isoformat()
    result = (
        supabase.table("service_prices")
        .select("amount_cents, currency, valid_from")
        .lte("valid_from", now)
        .order("valid_from", desc=True)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    row = result.data[0]
    return UnitPrice(
        amount_cents=row["amount_cents"],
        currency=row["currency"],
        valid_from=str(row["valid_from"]),
    )
