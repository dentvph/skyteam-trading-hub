# Session plans (Member Hub → Session plans)

The SkyTeam indicator posts plans through a TradingView alert webhook. Members see them in **Member Hub → Session plans**.

## Set up (owner, once)
1. CRM → **Member Hub** → **Session plans webhook** → **Copy**.
2. TradingView: create the alert on the indicator → **Notifications** → tick **Webhook URL** → paste the address.
3. Keep the address private. Anyone with it can post plans. **Make a new address** stops the old one at once; then update every alert.

## What to send
The alert message is JSON (TradingView may send it as `text/plain`; that's fine). Any other text is stored as a plain **Note**.

```json
{
  "kind": "ny",
  "symbol": "XAUUSD",
  "side": "buy",
  "grade": "A+",
  "price": 3755.2,
  "text": "SKY TEAM | XAUUSD | NY plan (6:30 AM)\nBUY (A+): IF sweep 3,745 AND 1m/5m MSS up → BUY …",
  "levels": [
    { "label": "TP1", "price": 3777.96, "role": "tp" },
    { "label": "Sweep", "price": 3745, "role": "trigger" },
    { "label": "Demand top", "price": 3700, "role": "poi-top" },
    { "label": "Demand bottom", "price": 3690, "role": "poi-bottom" }
  ]
}
```

| Field | Values |
| --- | --- |
| `kind` | `daily` (after the 5 PM close), `asia` (7 PM), `london` (1 AM), `ny` (7:30 AM): posted by the Smart Terminal (`web_post.py`), `trigger` (BUY / SELL READY), `note` |
| `text` | Required. The plan exactly as members should copy it (max 4,000 characters). |
| `side`, `grade`, `price`, `symbol` | Optional. `price` = current price, drawn as the blue line. |
| `levels[].role` | `price`, `pool`, `taken`, `poi-top`, `poi-bottom`, `trigger`, `entry`, `sl`, `tp` (max 40 levels) |

The hub shows the latest plan of each kind per symbol and the last 24 hours of triggers, each with a level map drawn from `levels`. The newest 500 posts are kept.
