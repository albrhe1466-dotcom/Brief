# Brief Cloud Router (Cloudflare Worker — $0/month)

This is Brief's own **zero-login, zero-Puter multi-provider router**. All provider secrets stay safely on Cloudflare (never inside the downloadable Brief app).

## 3-Minute Free Deployment

1. **Create a free Cloudflare account** (no credit card required for Workers Free — 100,000 requests/day).
2. **Deploy the Worker** from this `worker/` folder:
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
   Copy the URL it prints, e.g. `https://brief-cloud-router.<your-name>.workers.dev`.
3. **Add whichever provider secrets you want** (you can start with just the free Google AI Studio key!):
   ```bash
   npx wrangler secret put GEMINI_API_KEY         # Free tier available at aistudio.google.com
   npx wrangler secret put VERCEL_AI_GATEWAY_KEY  # $5/mo free credits on vercel.com -> AI Gateway (exact Claude 5.6 / GPT-6 / Gemini 4)
   npx wrangler secret put ANTHROPIC_API_KEY      # Optional: direct real Claude Haiku 5.5 / Sonnet 5.6 / Opus 5.6 / Fable 5.2
   npx wrangler secret put OPENAI_API_KEY         # Optional: direct real GPT-6 Luna / 6.1 Terra / 6.2 Sol / 6.3 Astra
   npx wrangler secret put OPENROUTER_API_KEY     # Optional: exact-model failover for all 3 providers
   npx wrangler secret put GROQ_API_KEY           # Optional: free open-weight pool (Llama/Qwen/GPT-OSS)
   npx wrangler secret put CEREBRAS_API_KEY       # Optional: free open-weight pool backup
   ```
4. **Paste your Worker URL into Brief:**
   Open Brief → **Settings → Free AI & Privacy → Brief Cloud Worker URL** → **Save & Test**.

## Zero Fake Model Swaps
- `ALLOW_FREE_OPEN_WEIGHT_FALLBACK` defaults to `"false"`.
- If a model requires a paid key you haven't added yet, the Worker returns an honest `HTTP 503` instead of secretly downgrading to an older model.
- Whenever you later add startup credits or a funded API key to this Worker, every Brief user gets those exact real models immediately with **zero app update** and **zero login**.

## Shared 4–5 Hour Usage Limiter
- Enforced server-side per device/IP across Gemini, Claude & OpenAI with the exact same tiers as Brief's UI (Light: 2–4% / 10% Ultra, Balanced: 5–7% / 35% Ultra, Flagship: 15–28% / 55% Ultra).
- Optionally uncomment `[[kv_namespaces]]` in `wrangler.toml` to persist usage counters across all Cloudflare edge locations.
