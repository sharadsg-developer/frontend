export type PageId = 'general' | 'iron-condor' | 'macd-scanner' | 'volume-profile' | 'daily-vp' | 'intraday-vp' | 'bull-put' | 'bear-call';

export type DataSourceMode = 'fastapi';

export type ConditionStatus = 'pass' | 'caution' | 'fail';

export interface TickerItem {
  id: string;
  symbol: string;
  displayName: string;
  price: number;
  change: number;
  changePct: number;
  currency: 'INR' | 'USD' | 'PTS';
  category: 'india-index' | 'commodity' | 'volatility' | 'us-index';
}

export interface DateConfig {
  tradingDate: string; // YYYY-MM-DD
  weeklyExpiry: string; // YYYY-MM-DD
  monthlyExpiry: string; // YYYY-MM-DD (auto-nearest forthcoming monthly expiry for stocks & futures)
}

export interface FyersAuthState {
  appId: string;
  secretId: string; // kept strictly in memory, never persisted to localStorage
  returnUrl: string;
  rawRedirectUrl: string;
  authCode: string;
  stateParam: string;
  statusCode: string;
  accessTokenActive: boolean;
  clientName: string;
  connectedAt: string | null;
  fastApiUrl: string;
  fastApiOnline: boolean;
  staticIp: string;
  appName: string;
}

export interface FundsData {
  totalBalance: number;
  availableMargin: number;
  utilizedMargin: number;
  collateralMargin: number;
  realizedPnl: number;
  unrealizedPnl: number;
  clearBalance: number;
  marginUtilizationPct: number;
}

export interface PositionItem {
  id: string;
  symbol: string;
  exchange: 'NSE' | 'BSE' | 'NFO' | 'MCX';
  product: 'INTRADAY' | 'MARGIN' | 'CNC';
  side: 'BUY' | 'SELL';
  qty: number;
  lotSize: number;
  avgPrice: number;
  ltp: number;
  realizedPnl: number;
  unrealizedPnl: number;
  expiry: string;
}

export interface OrderRequest {
  symbol: string;
  exchange: 'NSE' | 'BSE' | 'NFO' | 'MCX';
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT' | 'SL' | 'SL-M';
  product: 'INTRADAY' | 'MARGIN' | 'CNC';
  qty: number;
  price?: number;
  triggerPrice?: number;
  tag?: string;
}

export interface OrderRecord extends OrderRequest {
  orderId: string;
  status: 'PLACED' | 'FILLED' | 'PENDING' | 'REJECTED' | 'SIMULATED';
  timestamp: string;
  message: string;
  source: DataSourceMode;
}

export interface StrategyEvaluationRequest {
  symbol: string;
  strategy:
    | 'Iron Condor'
    | 'Credit Put Bull Spread'
    | 'Credit Call Bear Spread'
    | 'Short Strangle'
    | 'Long Straddle';
  tradingDate: string;
  expiryDate: string;
  spotPrice: number;
  iv: number;
  hv10: number;
  hv30: number;
  adx14: number;
  rsiDaily: number;
  rsiWeekly: number;
  indiaVix: number;
  niftyTrend: string;
}

export interface StrategyEvaluationResult {
  verdict: 'FAVORABLE' | 'NEUTRAL' | 'UNFAVORABLE';
  confidence: number;
  summary: string;
  reasons: { label: string; status: ConditionStatus; detail: string }[];
  suggestedAction: string;
  riskNotes: string;
  evaluatedAt: string;
  engine?: string;
  llmComputeMs?: number;
}

export interface IronCondorCondition {
  id: number;
  title: string;
  category: 'Market' | 'Volatility' | 'Trend & Range' | 'Options Flow' | 'Events & Seasonality';
  currentValue: string;
  targetRule: string;
  status: ConditionStatus;
  score: number; // 0 to 100
  rationale: string;
}

export interface VolatilityPoint {
  day: string;
  iv: number;
  hv10: number;
  hv30: number;
}

export interface AtrPoint {
  day: string;
  atr5: number;
  atr20: number;
}

export interface VolumePoint {
  day: string;
  volumeCr: number;
  avgVolumeCr: number;
}

export interface OptionChainPoint {
  strike: number;
  callOi: number;
  callOiChange: number;
  putOi: number;
  putOiChange: number;
  callIv: number;
  putIv: number;
  zone?: 'SUPPORT' | 'RESISTANCE' | 'ATM' | 'SHORT_PUT' | 'SHORT_CALL';
}

export interface PcrPoint {
  date?: string;
  day: string;
  pcr: number;
  callOi?: number;
  putOi?: number;
}

export interface AtmIvPoint {
  date?: string;
  day: string;
  atmIv: number;
  source?: 'live' | 'estimated';
}

export interface StraddlePoint {
  time: string;
  day?: string;
  straddlePrice: number;
  cePrice: number;
  pePrice: number;
  atmIv: number;
}

export interface IronCondorLeg {
  action: 'BUY' | 'SELL';
  type: 'PE' | 'CE';
  strike: number;
  premium: number;
  delta: number;
  symbol: string;
  role: string;
}

export interface IronCondorMetricsSnapshot {
  symbol: string;
  companyName: string;
  sector: string;
  spotPrice: number;
  lotSize: number;
  expiryDate: string;
  tradingDate: string;
  niftySpot: number;
  niftyChangePct: number;
  niftyDailyRangePct: number;
  niftyRangeBound: boolean;
  iv: number;
  ivPrev: number;
  hv10: number;
  hv10Prev: number;
  hv30: number;
  hv30Prev: number;
  atr5: number;
  atr5Prev: number;
  atr20: number;
  volumeTodayCr: number;
  volume5dAvgCr: number;
  volume20dAvgCr: number;
  callWritingOiChangePct: number;
  putWritingOiChangePct: number;
  pcr: number;
  straddleOpen: number;
  straddleCurrent: number;
  atmIvSpikePct: number;
  adx14: number;
  adx14Prev: number;
  supportZone: [number, number];
  resistanceZone: [number, number];
  srTouchCount: { support: number; resistance: number };
  rsiDaily: number;
  rsiWeekly: number;
  earningsDaysAway: number | null;
  upcomingEvent: string;
  seasonalityRangePct: number;
  seasonalityYearsRangeBound: string;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbStayProbabilityPct: number;
  legs: IronCondorLeg[];
  netCredit: number;
  maxProfitPerLot: number;
  maxLossPerLot: number;
  marginRequired: number;
  expectedRoiPct: number;
  lowerBreakeven: number;
  upperBreakeven: number;
  volatilitySeries: VolatilityPoint[];
  atrSeries: AtrPoint[];
  volumeSeries: VolumePoint[];
  pcrSeries?: PcrPoint[];
  atmIv5DaySeries?: AtmIvPoint[];
  optionChain: OptionChainPoint[];
  straddleSeries: StraddlePoint[];
  conditions: IronCondorCondition[];
  engineMeta?: {
    engine: string;
    quantComputeMs: number;
    llmComputeMs?: number;
  };
  aiReport?: IronCondorAiReport;
  aiError?: string;
}

export interface IronCondorAiReport {
  verdict: 'FAVORABLE' | 'SELECTIVE' | 'UNFAVORABLE';
  probabilityOfProfitPct: number;
  bbStayProbabilityPct: number;
  headline: string;
  executiveSummary: string;
  strikeGuidance: string;
  riskWarnings: string[];
  conditionOverrides?: {
    id: number;
    status: ConditionStatus;
    rationale: string;
  }[];
  generatedAt: string;
  model: string;
  engine?: string;
  llmComputeMs?: number;
}

export interface BotConfig {
  isRunning: boolean;
  autoExecute: boolean;
  appName: string;
  staticIp: string;
  maxDailyLoss: number;
  riskPerTradePct: number;
  maxOpenCondors: number;
  lastHeartbeat: string | null;
}

export interface MacdScannerConfig {
  macdMin?: number;
  macdSignalMin?: number;
  stochMax?: number;
  bbwpMinZone?: number;
  bbwpMaxZone?: number;
  includeRelaxed?: boolean;
  maxRelaxed?: number;
}

export interface MacdScannerResult {
  symbol: string;
  spotPrice: number | null;
  changePct: number | null;
  sessionVwap?: number | null;
  sessionVwapDate?: string | null;
  ema20?: number | null;
  ema50?: number | null;
  priceVsVwap?: boolean | null;
  emaTrendAligned?: boolean | null;
  macd: number;
  macdSignal: number;
  macdHist: number;
  stochK: number;
  stochD: number;
  stochDiff?: number;
  bbwp: number;
  bbwpZone: 'Contraction' | 'Early Expansion' | 'Solid Expansion' | 'Extended';
  bbwpSignal?: number;
  pvo: number;
  pvoSignal?: number | null;
  matchType: 'strict' | 'relaxed';
  relaxedConditions: string[];
  passedCount: number;
  totalConditions: number;
  score: number;
}

export interface MacdScannerBatchResponse {
  results: MacdScannerResult[];
  downtrendResults?: MacdScannerResult[];
  downtrendCount?: number;
  scanned: number;
  failed: number;
  strictCount: number;
  relaxedCount: number;
  computeMs: number;
}
