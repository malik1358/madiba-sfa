-- Move Tally voucher counters to the last virtual numbers used as of 1 Dec 2026.
-- Next Excel Generate issues one higher. Never move a counter backwards.
-- Last used: JC/025, RC/171, RNFR/005, RS/375, RNFD/806, NFD/2309.

INSERT INTO public.tally_voucher_sequences (series_key, prefix, last_number)
VALUES
  ('jeddah_cash', 'JC', 25),
  ('riyadh_cash', 'RC', 171),
  ('riyadh_retail', 'RNFR', 5),
  ('riyadh_store', 'RS', 375),
  ('riyadh_credit', 'RNFD', 806),
  ('non_food', 'NFD', 2309)
ON CONFLICT (series_key) DO UPDATE
SET prefix = EXCLUDED.prefix,
    last_number = GREATEST(public.tally_voucher_sequences.last_number, EXCLUDED.last_number),
    updated_at = now();
