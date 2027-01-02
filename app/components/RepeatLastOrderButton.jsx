"use client";

export default function RepeatLastOrderButton({
  itemCount = 0,
  language = "en",
  disabled = false,
  onRepeat,
}) {
  if (!(itemCount > 0)) return null;
  const ar = language === "ar";
  return (
    <button
      type="button"
      className="repeatLastOrderButton"
      onClick={onRepeat}
      disabled={disabled}
    >
      <strong>{ar ? "إعادة آخر طلب" : "Repeat last order"}</strong>
      <span>
        {ar
          ? `${itemCount} أصناف من آخر فاتورة`
          : `${itemCount} items from the last invoice`}
      </span>
    </button>
  );
}
