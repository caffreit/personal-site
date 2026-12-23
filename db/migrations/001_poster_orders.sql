-- Intended for a NEW, separate production PostgreSQL database.
-- Never run against the preview database. Deliberately fails on pre-existing tables.
BEGIN;
CREATE TABLE poster_orders (
  stripe_session_id text PRIMARY KEY CHECK (stripe_session_id ~ '^cs_live_[A-Za-z0-9_]+$'),
  stripe_payment_intent_id text NOT NULL UNIQUE CHECK (stripe_payment_intent_id ~ '^pi_[A-Za-z0-9_]+$'),
  poster_id text NOT NULL,
  variant_id text NOT NULL,
  customer_email text NOT NULL CHECK (length(trim(customer_email)) > 0),
  shipping_address jsonb NOT NULL CHECK (jsonb_typeof(shipping_address) = 'object'),
  amount_paid integer NOT NULL CHECK (amount_paid > 0),
  shipping_amount integer NOT NULL CHECK (shipping_amount > 0 AND shipping_amount < amount_paid),
  currency text NOT NULL CHECK (currency = 'eur'),
  status text NOT NULL DEFAULT 'paid' CHECK (status IN (
    'paid','submitting','submitted','submission_rejected','needs_reconciliation',
    'on_hold','in_production','shipped','completed','cancelled','failed'
  )),
  prodigi_order_id text UNIQUE CHECK (prodigi_order_id ~ '^ord_[0-9]+$'),
  tracking_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((poster_id = 'greek-theogony' AND variant_id = 'translucent')
      OR (poster_id = 'transit-theogony' AND variant_id = 'ring'))
);
CREATE INDEX poster_orders_status_updated_idx ON poster_orders (status, updated_at);
CREATE TABLE poster_emails (
  stripe_session_id text NOT NULL REFERENCES poster_orders(stripe_session_id),
  kind text NOT NULL CHECK (kind IN ('confirmation','shipment')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','needs_review')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  provider_email_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stripe_session_id, kind)
);
CREATE INDEX poster_emails_status_created_idx ON poster_emails (status, created_at);
COMMIT;
