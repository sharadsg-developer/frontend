import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '1mb' }));

// Shared server-side Gemini client
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Unexpected server error occurred.';
}

// Public runtime configuration for the browser. Do not place credentials here.
app.get('/api/runtime-config', (_req, res) => {
  const fastApiUrl = (
    (process.env.VITE_FASTAPI_URL ?? '').trim() ||
    'https://households-venues-designer-bruce.trycloudflare.com'
  ).replace(/\/+$/, '');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ fastApiUrl });
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'AI Trading Bot Web Server',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    appName: 'Algo trading app',
    staticIp: '223.235.241.210',
  });
});

/**
 * Returns non-secret Fyers environment variable configuration status.
 * FYERS_SECRET_ID is strictly server-side and never sent to the browser.
 */
app.get('/api/fyers/env-status', (_req, res) => {
  const appId = (process.env.FYERS_APP_ID ?? '').trim();
  const secretConfigured = Boolean((process.env.FYERS_SECRET_ID ?? '').trim());
  const returnUrl = (process.env.FYERS_RETURN_URL ?? '').trim();
  const state = 'ai_trading_bot_state';

  const loginUrl =
    appId && returnUrl
      ? `https://api-t1.fyers.in/api/v3/generate-authcode?client_id=${encodeURIComponent(
          appId
        )}&redirect_uri=${encodeURIComponent(
          returnUrl
        )}&response_type=code&state=${encodeURIComponent(state)}`
      : '';

  res.json({
    appIdConfigured: Boolean(appId),
    secretIdConfigured: secretConfigured,
    returnUrlConfigured: Boolean(returnUrl),
    appId,
    returnUrl,
    loginUrl,
  });
});

/**
 * Automatically deciphers a pasted Fyers OAuth redirect URL and separates
 * auth_code, state, status (s), and code without manual string splitting.
 */
app.post('/api/fyers/decipher-link', (req, res) => {
  const rawUrl = typeof req.body?.redirectUrl === 'string' ? req.body.redirectUrl.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ valid: false, error: 'redirectUrl is required.' });
    return;
  }

  try {
    let parsed: URL;
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
      parsed = new URL(rawUrl);
    } else if (rawUrl.startsWith('?') || rawUrl.includes('auth_code=')) {
      parsed = new URL(`https://placeholder.local/${rawUrl.startsWith('?') ? rawUrl : `?${rawUrl}`}`);
    } else {
      res.status(400).json({
        valid: false,
        error: 'Redirect URL must begin with http(s):// or contain auth_code=.',
      });
      return;
    }

    const authCode = parsed.searchParams.get('auth_code') ?? parsed.searchParams.get('code_token') ?? '';
    const state = parsed.searchParams.get('state') ?? '';
    const status = parsed.searchParams.get('s') ?? '';
    const code = parsed.searchParams.get('code') ?? '';

    if (!authCode) {
      res.status(400).json({
        valid: false,
        state,
        status,
        code,
        error: 'No auth_code parameter was found in the redirect URL.',
      });
      return;
    }

    res.json({
      valid: true,
      authCode,
      state,
      status: status || 'ok',
      code: code || '200',
    });
  } catch {
    res.status(400).json({ valid: false, error: 'Unable to parse redirect URL.' });
  }
});

/**
 * General Strategy Condition Evaluation Engine (powered by Gemini Interactions API).
 */
app.post('/api/ai/evaluate-strategy', async (req, res) => {
  try {
    const body = req.body ?? {};
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().slice(0, 32) : '';
    const strategy = typeof body.strategy === 'string' ? body.strategy.trim().slice(0, 64) : '';
    if (!symbol || !strategy) {
      res.status(400).json({ error: 'symbol and strategy are required.' });
      return;
    }

    const ai = getGeminiClient();

    const prompt = `Evaluate whether current market and volatility conditions are favorable for executing the "${strategy}" options strategy on NSE stock/index "${symbol}".

Input Telemetry:
- Trading Date: ${String(body.tradingDate ?? 'N/A')}
- Expiry Date (Monthly for Stocks): ${String(body.expiryDate ?? 'N/A')}
- Spot Price: ${Number(body.spotPrice ?? 0)}
- Implied Volatility (IV): ${Number(body.iv ?? 0)}%
- HV(10): ${Number(body.hv10 ?? 0)}%
- HV(30): ${Number(body.hv30 ?? 0)}%
- ADX(14): ${Number(body.adx14 ?? 0)}
- RSI(14) Daily: ${Number(body.rsiDaily ?? 0)}
- RSI(14) Weekly: ${Number(body.rsiWeekly ?? 0)}
- India VIX: ${Number(body.indiaVix ?? 0)}
- Nifty Trend Context: ${String(body.niftyTrend ?? 'Range bound')}

Respond strictly as JSON matching the required schema. Be concise, quantitative, and practical like an institutional NSE options desk strategist. Explain clearly why each major factor supports or opposes the strategy.`;

    const t0 = performance.now();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are an institutional Indian equity derivatives (NSE/F&O) quantitative strategy evaluator. Provide clear, data-backed assessments without hype or financial guarantees.',
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            verdict: {
              type: 'string',
              enum: ['FAVORABLE', 'NEUTRAL', 'UNFAVORABLE'],
            },
            confidence: {
              type: 'number',
              description: 'Integer confidence score between 0 and 100.',
            },
            summary: {
              type: 'string',
              description: 'Concise 2-3 sentence summary explaining the prediction.',
            },
            reasons: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  status: { type: 'string', enum: ['pass', 'caution', 'fail'] },
                  detail: { type: 'string' },
                },
                required: ['label', 'status', 'detail'],
              },
            },
            suggestedAction: { type: 'string' },
            riskNotes: { type: 'string' },
          },
          required: ['verdict', 'confidence', 'summary', 'reasons', 'suggestedAction', 'riskNotes'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty evaluation response.' });
      return;
    }

    const parsed = JSON.parse(raw);
    const llmComputeMs = Math.round(performance.now() - t0);
    res.json({
      ...parsed,
      evaluatedAt: new Date().toISOString(),
      engine: 'express-gemini',
      llmComputeMs,
    });
  } catch (err) {
    console.error('Error in /api/ai/evaluate-strategy:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

/**
 * Full 14-Point Iron Condor AI Condition Evaluation Engine.
 */
app.post('/api/ai/evaluate-iron-condor', async (req, res) => {
  try {
    const snapshot = req.body?.snapshot;
    if (!snapshot || typeof snapshot.symbol !== 'string') {
      res.status(400).json({ error: 'Valid Iron Condor metrics snapshot is required.' });
      return;
    }

    const ai = getGeminiClient();

    const compactConditions = Array.isArray(snapshot.conditions)
      ? snapshot.conditions.map((c: { id: number; title: string; currentValue: string; targetRule: string; status: string }) => ({
          id: c.id,
          title: c.title,
          currentValue: c.currentValue,
          targetRule: c.targetRule,
          quantitativeStatus: c.status,
        }))
      : [];

    const prompt = `Evaluate this NSE F&O stock for an Iron Condor trade using all 14 mandatory conditions and Bollinger Band probability analysis.

Symbol: ${snapshot.symbol} (${snapshot.companyName ?? ''})
Spot Price: ${snapshot.spotPrice}
Monthly Expiry (Stocks): ${snapshot.expiryDate}
Bollinger Band Range: [${snapshot.bbLower}, ${snapshot.bbMiddle}, ${snapshot.bbUpper}]
Estimated BB Stay Probability: ${snapshot.bbStayProbabilityPct}%
Support Zone: [${snapshot.supportZone?.[0]}, ${snapshot.supportZone?.[1]}]
Resistance Zone: [${snapshot.resistanceZone?.[0]}, ${snapshot.resistanceZone?.[1]}]
Suggested Legs: ${JSON.stringify(snapshot.legs)}
Net Credit: ${snapshot.netCredit} | Max Profit/Lot: ${snapshot.maxProfitPerLot} | Max Loss/Lot: ${snapshot.maxLossPerLot}

14 Rule Checks:
${JSON.stringify(compactConditions, null, 2)}

Provide:
1. Overall verdict: "FAVORABLE", "SELECTIVE", or "UNFAVORABLE".
2. probabilityOfProfitPct (0-100) and bbStayProbabilityPct (0-100).
3. A crisp 1-line headline, a 3-sentence executiveSummary covering volatility compression, options flow, RSI 20-40 rule, and event/seasonality factors.
4. strikeGuidance commenting specifically on keeping short strikes beyond the historical S&R zones and Bollinger Band boundaries.
5. riskWarnings (array of 2-4 crisp bullet warnings).
6. conditionOverrides: concise sharper AI rationale for all 14 condition IDs (1..14).`;

    const t0 = performance.now();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are an expert Indian options strategist analyzing Iron Condor setups on NSE stock derivatives. Strictly respect all 14 conditions including the user-specified RSI(14) 20-40 rule, and explain edge cases clearly.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            verdict: {
              type: 'string',
              enum: ['FAVORABLE', 'SELECTIVE', 'UNFAVORABLE'],
            },
            probabilityOfProfitPct: { type: 'number' },
            bbStayProbabilityPct: { type: 'number' },
            headline: { type: 'string' },
            executiveSummary: { type: 'string' },
            strikeGuidance: { type: 'string' },
            riskWarnings: {
              type: 'array',
              items: { type: 'string' },
            },
            conditionOverrides: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'integer' },
                  status: { type: 'string', enum: ['pass', 'caution', 'fail'] },
                  rationale: { type: 'string' },
                },
                required: ['id', 'status', 'rationale'],
              },
            },
          },
          required: [
            'verdict',
            'probabilityOfProfitPct',
            'bbStayProbabilityPct',
            'headline',
            'executiveSummary',
            'strikeGuidance',
            'riskWarnings',
            'conditionOverrides',
          ],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty Iron Condor evaluation.' });
      return;
    }

    const parsed = JSON.parse(raw);
    const llmComputeMs = Math.round(performance.now() - t0);
    res.json({
      ...parsed,
      generatedAt: new Date().toISOString(),
      model: 'gemini-helium',
      engine: 'express-gemini',
      llmComputeMs,
    });
  } catch (err) {
    console.error('Error in /api/ai/evaluate-iron-condor:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Trading Bot server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
