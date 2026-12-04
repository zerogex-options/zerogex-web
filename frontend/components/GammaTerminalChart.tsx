"use client";

/**
 * GammaTerminalChart — ZeroGEX's proprietary price + dealer-gamma instrument.
 *
 * The whole reason this exists (and the reason it beats a generic price chart):
 * it fuses live candles with the dealer-gamma structure we compute nowhere
 * else. On one surface a trader sees WHERE price is AND where the market makers
 * are forced to trade against it — the Gamma Flip regime boundary, the Call and
 * Put Walls, Max Pain, and a price-aligned gamma-structure rail (a silhouette of
 * net dealer gamma by price, so the "walls" show up as literal bars beside the
 * candles). No public charting tool draws this because no public charting tool
 * has the positioning engine behind it.
 *
 * Rendering is hand-rolled SVG (no chart lib) for three reasons: pixel control
 * over the gamma overlays, zero new dependencies, and full theme reactivity —
 * every color is a CSS custom property, so the instrument re-skins instantly
 * across all twelve ZeroGEX palettes in light and dark.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Activity, Camera, ChartArea, ChartCandlestick, ChartLine, ChevronDown, ChevronsRight, Eye, EyeOff, HelpCircle, Info, Maximize2, Minimize2, Moon, Pause, Play, Repeat, Rewind, SlidersHorizontal, Sun, type LucideIcon } from "lucide-react";
import TooltipWrapper from "./TooltipWrapper";
import FuturesContractBadge from "./FuturesContractBadge";
import FuturesLevelsChip from "./FuturesLevelsChip";
import ChartSymbolMenu from "./ChartSymbolMenu";
import ChartLayersPanel, { type LayerPanelGroup, type LayerPanelPreset, type LayerPanelRow } from "./ChartLayersPanel";
import { useApiData, useFlowCentroids, useMarketQuote, useGEXByStrike, useGEXProfile, useGEXSummary, useSessionCloses, useSessionLevels, type SessionClosesData, type VolatilityGaugeData } from "@/hooks/useApiData";
import { useMarketHistorical, type PriceBar } from "@/hooks/useMarketHistorical";
import { useStrikeProfileTimeseries, type StrikeProfileStrike } from "@/hooks/useStrikeProfileTimeseries";
import { useReplayFrameRows } from "@/hooks/useReplayFrameRows";
import { useTechnicals } from "@/hooks/useTechnicals";
import { useTimeframe, type UnderlyingSymbol } from "@/core/TimeframeContext";
import { getPrimaryPriceChangeSummary, getExtendedHoursRow } from "@/core/priceChange";
import { resolvePriceSession } from "@/core/sessionCloses";
import { futuresDelayLabel, futuresFeedBehind } from "@/core/futuresDataStatus";
import { omitClosedMarketTimes, shouldOmitClosedMarketTimes, isIndexSymbol, isWithinRegularMarketHours, isWithinTradingHoursForSymbol, etDateKeyFor, etTodayDateKey, etTradingDateLabel, omitOutOfHoursForSymbol } from "@/core/utils";
import { overlayLiveTick } from "@/core/liveTipCandle";
import { wheelAction } from "@/core/wheelZoom";
import ZoomCluster from "@/components/ChartZoomCluster";
import { barsPrintedSince } from "@/core/chartViewHold";
import {
  cumulativeNetVolume,
  lastSessionStartIndex,
  netVolumeAreaPaths,
  netVolumeScale,
  signedAreaSegments,
  tradingSessionKeyFor,
  VOLUME_MODE_LABELS,
  type VolumeMode,
} from "@/core/netVolumeSeries";
import { seriesRollNote, summarizeSeriesContracts } from "@/core/futuresContract";
import { useCoarsePointer, useIsMobile } from "@/hooks/useIsMobile";
import { FULLSCREEN_LAYER_STYLE, useChartFullscreen } from "@/hooks/useChartFullscreen";
import LoadingSpinner from "./LoadingSpinner";
import ErrorMessage from "./ErrorMessage";
import ExpirationMultiSelect from "./ExpirationMultiSelect";
import { useSharedExpirations } from "@/hooks/useSharedExpirations";
import { useZeroDteOption } from "@/hooks/useZeroDteOption";
import { selectionIsRollingZeroDte } from "@/core/expirationPersistence";
import { chartSvgToPngBlob, downloadBlob, resolvedBackground } from "@/core/chartImageExport";
import { useChipInk, useLevelInk } from "@/hooks/useChartTheme";
import { useChartExpirations } from "@/hooks/useChartExpirations";
import { useInDashboardWidget } from "@/core/dashboardWidget";
import { useLinkedPriceAxis } from "@/core/linkedPriceAxis";
import { netGexAtSpotOrNull, atSpotGammaForScope, aboveFlipBandIsLong, offScaleBandIsLong, cumulativeNetGexAtSpot, longGammaAtSpot } from "@/core/gammaRegime";
import { firstLevel, levelOrNull } from "@/core/levelValue";
import { latestBookBucket } from "@/core/strikeHistory";
import { expiredAtCloseNote, expiredExcludedDates } from "@/core/expiredAtClose";
import { computeMaxPainFromStrikes } from "@/core/keyLevels";
import { flipStatusChip } from "@/core/flipStatusChip";
import { resolveRewindBucket } from "@/core/rewindBucket";
import { useLinkedRewind, type SharedRewind } from "@/core/linkedRewind";
import { PIN_ABSENT_DETAIL, PIN_ABSENT_LABEL, PIN_FAR_LINE_OPACITY, pinDistance, pinLineLabel, showsPinAbsent } from "@/core/pinStrike";
import { chartWallLabel, chartWallTier, type LiveWallsResponse } from "@/core/wallAlerts";
import { barClock, formatBarDuration } from "@/core/barClock";
import { candleGridOffsetMs, candleStartMs } from "@/core/candleGrid";
import { buildRibbonLayer, ribbonBucketKey, tierFor, RIBBON_MIN_NORM, RIBBON_TIER_OPACITY } from "@/core/gexRibbons";
import { centroidPath, centroidRange, centroidsForBars } from "@/core/flowCentroids";
import {
  clampEmaLength,
  emaPath,
  emaRange,
  emaSeries,
  emaStep,
  emaWarmupCloses,
  parseEmaLines,
  EMA_DEFAULT_LINES,
  EMA_MAX_LENGTH,
  EMA_MIN_LENGTH,
  type EmaLine,
} from "@/core/movingAverages";
import {
  buildExpirationSplit,
  expirationOpacityRamp,
  expirationShares,
  shownExpirations,
  type ExpirationSegment,
} from "@/core/expirationGradient";
import {
  dteLabel,
  expiryBreakdown,
  expiryScopeLabel,
  levelsForStrike,
  nearestDrawnLevel,
  nearestStrike,
  readoutPlacement,
  shareOfPeak,
  type PanelStrikeRow,
} from "@/core/strikePanelHover";
import { strikeAxisLabels } from "@/core/strikeAxis";
import { chartSessionLabel } from "@/core/chartSessionLabel";
import { buildExpectedRange, dailyExpectedMove, type HorizonKey } from "@/app/live-bulletin/bulletinHelpers";
import { isFuturesSymbol, volIndexPricesSymbol, volatilityIndexFor } from '@/core/symbols';
import { chartSessionLevels } from "@/core/sessionLevels";

type ChartTimeframe = "1min" | "4min" | "5min" | "15min" | "1hr" | "1day";
type PriceStyle = "candles" | "line" | "area";

// The price-style switch, drawn as icons: the toolbar names them in a tooltip.
const PRICE_STYLES: ReadonlyArray<{ value: PriceStyle; label: string; Icon: LucideIcon }> = [
  { value: "candles", label: "Candles", Icon: ChartCandlestick },
  { value: "line", label: "Line", Icon: ChartLine },
  { value: "area", label: "Area", Icon: ChartArea },
];

const TIMEFRAMES: Array<{ value: ChartTimeframe; label: string; minutes: number }> = [
  { value: "1min", label: "1m", minutes: 1 },
  { value: "5min", label: "5m", minutes: 5 },
  { value: "15min", label: "15m", minutes: 15 },
  { value: "1hr", label: "1H", minutes: 60 },
  { value: "1day", label: "1D", minutes: 1440 },
];

// The Fuseline Radar's 4-minute candle, offered only where `fourMinuteCandles`
// is set, to match the 4-minute chart a Fuse trade is planned on. The API
// serves no 4-minute interval, so these are built here from 1-minute bars,
// counted from the session open (core/candleGrid).
const FOUR_MINUTE: { value: ChartTimeframe; label: string; minutes: number } = { value: "4min", label: "4m", minutes: 4 };
const ALL_TIMEFRAMES = [TIMEFRAMES[0], FOUR_MINUTE, ...TIMEFRAMES.slice(1)];
// What each timeframe asks the API for. Only the built candle differs.
const fetchTimeframe = (tf: ChartTimeframe): ChartTimeframe => (tf === "4min" ? "1min" : tf);

// The interval one step finer than each candle, used to build the growing
// replay candle smoothly (same idea as /replay: a 5-min candle plays at 1-min
// resolution). 1-min has no finer supported interval, so it replays per-candle.
const SUB_INTERVAL: Record<ChartTimeframe, ChartTimeframe | null> = {
  "1min": null,
  "4min": "1min",
  "5min": "1min",
  "15min": "5min",
  "1hr": "15min",
  "1day": "1hr",
};
const tfMinutes = (tf: ChartTimeframe): number => ALL_TIMEFRAMES.find((t) => t.value === tf)?.minutes ?? 5;

interface Bar {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  upVolume: number;
  downVolume: number;
}

interface OverlayState {
  levels: boolean; // gamma flip + call/put walls
  maxPain: boolean;
  king: boolean; // GEX King (whole-chain heaviest-gamma strike)
  pin: boolean; // pin strike (reachable 0DTE positive-gamma pin)
  vwap: boolean;
  rail: boolean; // gamma structure rail
  regime: boolean; // long/short gamma background zones
  expectedRange: boolean; // IV-derived ±1σ expected-range band (Daily/Weekly/Monthly)
  barTimer: boolean; // countdown + elapsed on the forming candle
  ribbons: boolean; // GEX ribbons: per-strike dealer gamma through time, behind the tape
  volume: boolean; // volume pane under the tape; off hands its height to the price pane
  sessionLevels: boolean; // prior-day high/low/close + pre-market high/low lines (the top row always shows the numbers)
  centroids: boolean; // call / put centroids: where the session's option trading is centered, through time
  ema: boolean; // EMAs: up to three exponential moving averages of the close (13 / 40 / 200 out of the box)
  // Per-line switches for the three gamma levels. Read only on a surface that
  // passes `splitGammaLevels`; everywhere else the one `levels` switch rules.
  flipLine: boolean;
  callWallLine: boolean;
  putWallLine: boolean;
}

/** An overlay a surface can force off (and drop the switch for). */
export type ChartOverlayKey = keyof OverlayState;

/** A level a surface adds to the chart: a line, a name chip and a right-axis tag. */
export interface ChartExtraLevel {
  key: string;
  label: string;
  value: number;
  color: string;
  /** SVG dash pattern; empty for a solid line. */
  dash: string;
}

/** A shaded price band a surface adds under the tape. */
export interface ChartExtraBand {
  key: string;
  from: number;
  to: number;
  color: string;
  opacity: number;
}

/**
 * What a surface's own side column (see `sideColumn`) needs to draw on the
 * chart's exact price scale: the column's x span and the live price mapping,
 * which already carries the reader's zoom and pan.
 */
export interface ChartSideColumnContext {
  left: number;
  right: number;
  top: number;
  bottom: number;
  yPrice: (price: number) => number;
  priceForY: (y: number) => number;
  /** The phone-sized canvas: less room, smaller type. */
  compact: boolean;
}

const DEFAULT_OVERLAYS: OverlayState = {
  levels: true,
  maxPain: true,
  pin: true,
  vwap: true,
  rail: true,
  regime: true,
  // Off by default: a new overlay shouldn't reshape every existing user's chart
  // unasked. The stored-prefs merge leaves them false for returning users too.
  king: false,
  // That reasoning still holds for Expected Range, and this stays false. What it
  // does not cover is discoverability: off-by-default made the band hard to FIND
  // rather than merely quiet, and a daily user asked for an IV expected-range
  // high/low by name without knowing the switch was already in their toolbar.
  // That is answered by the one-line description beside its switch in the
  // Layers panel, which costs a returning user nothing; flipping this to true
  // would redraw every existing chart to answer one person's question.
  expectedRange: false,
  barTimer: false,
  ribbons: false,
  volume: true,
  // Off for the same reason as King: five more lines is a lot to add to every
  // chart unasked, and the numbers are always in the row above the tape. The
  // member who asked for these asked for exactly that split.
  sessionLevels: false,
  // Off like King: four more lines through the tape is a lot to add unasked.
  centroids: false,
  // Off for the same reason: three more lines through the tape, asked for by
  // the members who chart them (13 / 40 / 200), not by everyone.
  ema: false,
  flipLine: true,
  callWallLine: true,
  putWallLine: true,
};

const OVERLAY_STORAGE_KEY = "zg.gammaChart.overlays.v1";
const STYLE_STORAGE_KEY = "zg.gammaChart.style.v1";
// Persisted volume pane view: stacked up/down columns, or the running net
// cumulative (see core/netVolumeSeries).
const VOLUME_MODE_STORAGE_KEY = "zg.gammaChart.volumeMode.v1";
// Persisted Expected-range horizon (Daily / Weekly / Monthly) for the overlay.
const ER_HORIZON_STORAGE_KEY = "zg.gammaChart.erHorizon.v1";
// Persisted ribbon opacity multiplier (see RIBBON_OPACITY_DEFAULT).
const RIBBON_OPACITY_STORAGE_KEY = "zg.gammaChart.ribbonOpacity.v1";
// Persisted EMA lines: each one's length and switch (core/movingAverages).
const EMA_STORAGE_KEY = "zg.gammaChart.ema.v1";

// The EMA lines' color and weight, by slot (first, second, third line), not by
// length, so a line keeps its look when its length is changed. The colors are
// their own tokens in globals.css, set apart from every level's color in every
// palette (tests/chartLevelPalette.test.ts holds them there). The slower lines
// default to the heavier strokes.
const EMA_COLORS = ["var(--color-ema-1)", "var(--color-ema-2)", "var(--color-ema-3)"] as const;
const EMA_WIDTHS = [1.3, 1.6, 2] as const;

// ── Geometry (SVG viewBox coordinates; the SVG scales to its container) ──────
//
// Two canvases. DESKTOP is the fixed 1360×636 board the instrument was drawn
// on, scaled to whatever width the card has. That scaling is fine on a monitor
// and ruinous on a phone: at 358px wide every 11-unit label renders at under
// 3px. It used to be rescued by a 1000px minimum width inside a sideways
// scroller, which made the chart something you swiped around rather than read.
//
// COMPACT is built for the width it is drawn at, one viewBox unit per CSS px,
// so the same 10–11 unit labels are real 10–11px text. It is portrait-shaped
// (taller than wide, capped by the viewport's height), keeps the price tags
// inside the axis column instead of hanging an 82-unit gutter over the plot,
// and narrows the rail. It applies to a card under 900px on a phone-sized
// viewport or a touch screen, and to one under 700px driven by a mouse; wider
// desktop cards get the desktop board drawn at their own width (see
// desktopCanvas).
//
// The field names are the SCREAMING_CASE constants they replaced, destructured
// back into locals at the top of the component, so the drawing code reads the
// same either way.
interface ChartCanvas {
  compact: boolean;
  VW: number;
  VH: number;
  PAD_TOP: number;
  PRICE_BOTTOM: number;
  VOL_TOP: number;
  VOL_BOTTOM: number;
  TIME_AXIS_Y: number; // clock-time row
  DATE_AXIS_Y: number; // grouped trading-date row, below the times
  PLOT_LEFT: number;
  PLOT_RIGHT: number;
  INNER_PAD_X: number; // left inset before the first bar
  // Right-side gutter reserved between the newest bar and the price axis, so
  // the last candle is never hidden under the wall / gamma / last-price tags
  // that sit on the axis. (Grid + level lines still run the full width to
  // PLOT_RIGHT; only the bars are inset.)
  PAD_RIGHT: number;
  // The inline rail's column. Its center and half-width are derived per
  // instance (see `railCenter` / `railHalf`), because a panelled rail spans its
  // own element instead of this column.
  RAIL_LEFT: number;
  RAIL_RIGHT: number;
  // Terminal mode (hideRail): the tape runs out to where the rail used to end,
  // keeping the same-width axis / tag column beside it.
  PLOT_RIGHT_NO_RAIL: number;
  // Offset from the plot edge to the axis labels (`axisColX`).
  AXIS_LABEL_GAP: number;
}

const DESKTOP_CANVAS: ChartCanvas = {
  compact: false,
  VW: 1360,
  VH: 636,
  PAD_TOP: 46,
  PRICE_BOTTOM: 486,
  VOL_TOP: 508,
  VOL_BOTTOM: 586,
  TIME_AXIS_Y: 604,
  DATE_AXIS_Y: 620,
  PLOT_LEFT: 16,
  PLOT_RIGHT: 1092,
  INNER_PAD_X: 12,
  PAD_RIGHT: 82,
  RAIL_LEFT: 1172,
  RAIL_RIGHT: 1352,
  PLOT_RIGHT_NO_RAIL: 1352 - (1172 - 1092),
  AXIS_LABEL_GAP: 10,
};

// The shortest the width-aware desktop board gets (see desktopCanvas).
const DESKTOP_MIN_VH = 460;
// The shortest a full-screen board gets: a short window keeps a readable tape
// rather than clipping the time axis off the bottom.
const FULLSCREEN_MIN_VH = 360;
// The full-width board's rail, which is the only one its title fits.
const DESKTOP_RAIL_W = DESKTOP_CANVAS.RAIL_RIGHT - DESKTOP_CANVAS.RAIL_LEFT;
// Narrowest card (CSS px) a mouse-driven desktop draws the desktop board at.
// Below it the board's fixed axis column and gutters would leave the tape a
// sliver, so the compact canvas takes over there too. Measured as the card's
// clientWidth — inside its 1px border. Exported for surfaces that size the
// card (the Gamma Terminal tile), so they can keep it on the desktop board.
export const DESKTOP_MIN_WIDTH = 700;

/**
 * The desktop board at the card's own width, 1 unit = 1 CSS px. The 1360-unit
 * board used to be scaled to fit its card. Beside the ladders on the Terminal
 * page (550-1080px) and on the Dashboard (690-1210px) that shrank its 10-11
 * unit labels to 4-9px, so narrower cards were the first to get the board
 * drawn at their width. Wider ones kept the scaling, which was harmless while
 * the Terminal page stopped at 1536px. It doesn't any more (it fills the space
 * a collapsed sidebar leaves), and at 2000px the scaled board printed 15px
 * labels on a tape no roomier than the board's own.
 *
 * So the frame takes the card's width either way. The axis column and the
 * type keep their size; narrower, the tape and the rail give up the width,
 * and wider, the tape takes it while the rail stays the board's 180. The
 * height follows the width in proportion, to a floor, so a card wider than
 * the board stands exactly as tall as the scaled board did (My Dashboard
 * predicts that height; see estimatedChartHeight). At 1360 this returns the
 * board unchanged.
 *
 * `fillHeight` is the full-screen board: drawn 1:1 at any width, the wide
 * screen included, and as tall as the space the window leaves it, so the
 * tape takes the whole screen in both directions.
 */
function desktopCanvas(width: number, fillHeight: number | null = null): ChartCanvas {
  const D = DESKTOP_CANVAS;
  const VW = Math.round(width);
  if (VW === D.VW && fillHeight == null) return D;
  const VH =
    fillHeight != null
      ? Math.max(FULLSCREEN_MIN_VH, Math.round(fillHeight))
      : Math.max(DESKTOP_MIN_VH, Math.round((D.VH * VW) / D.VW));
  // The same stack as the board, measured up from its bottom edge.
  const DATE_AXIS_Y = VH - (D.VH - D.DATE_AXIS_Y);
  const TIME_AXIS_Y = VH - (D.VH - D.TIME_AXIS_Y);
  const VOL_BOTTOM = VH - (D.VH - D.VOL_BOTTOM);
  const VOL_TOP = VOL_BOTTOM - (D.VOL_BOTTOM - D.VOL_TOP);
  const PRICE_BOTTOM = VOL_TOP - (D.VOL_TOP - D.PRICE_BOTTOM);
  const RAIL_RIGHT = VW - (D.VW - D.RAIL_RIGHT);
  const railW = D.RAIL_RIGHT - D.RAIL_LEFT;
  const RAIL_LEFT = RAIL_RIGHT - Math.round(Math.min(railW, Math.max(130, (VW * railW) / D.VW)));
  const axisW = D.RAIL_LEFT - D.PLOT_RIGHT;
  return {
    ...D,
    VW,
    VH,
    PRICE_BOTTOM,
    VOL_TOP,
    VOL_BOTTOM,
    TIME_AXIS_Y,
    DATE_AXIS_Y,
    PLOT_RIGHT: RAIL_LEFT - axisW,
    RAIL_LEFT,
    RAIL_RIGHT,
    PLOT_RIGHT_NO_RAIL: RAIL_RIGHT - axisW,
  };
}

/**
 * The inline rail's width range on `c`, in chart units: from a column still
 * wide enough to read a bar in, to as wide as leaves the tape a usable width
 * beside it. `fallback` is the canvas's own (undragged) width.
 */
function railWidthBounds(c: ChartCanvas): { min: number; max: number; fallback: number } {
  const axisW = c.RAIL_LEFT - c.PLOT_RIGHT;
  const min = c.compact ? 50 : 90;
  const max = Math.max(min, c.RAIL_RIGHT - axisW - c.PLOT_LEFT - (c.compact ? 160 : 320));
  return { min, max, fallback: c.RAIL_RIGHT - c.RAIL_LEFT };
}

/** `c` with its inline rail `width` chart units wide (clamped); the tape gives or takes the difference. */
function withRailWidth(c: ChartCanvas, width: number): ChartCanvas {
  const { min, max } = railWidthBounds(c);
  const axisW = c.RAIL_LEFT - c.PLOT_RIGHT;
  const RAIL_LEFT = c.RAIL_RIGHT - Math.round(clamp(width, min, max));
  return { ...c, RAIL_LEFT, PLOT_RIGHT: RAIL_LEFT - axisW };
}

// A dragged rail edge within this many chart units of the canvas's own width
// snaps back onto it, so the default is easy to land on again.
const RAIL_WIDTH_MAGNET = 8;
// One arrow-key press on the rail's edge.
const RAIL_WIDTH_KEY_STEP = 10;

// Widest card (CSS px) that still gets the compact canvas on a phone-sized or
// touch screen. Exported with DESKTOP_MIN_WIDTH for surfaces that predict the
// chart's height (My Dashboard's ladder estimate).
export const COMPACT_MAX_WIDTH = 900;
// Narrowest the compact canvas is drawn 1:1; a narrower card scales it down.
// Exported for the Gamma Terminal tile, which keeps its chart at least this wide.
export const COMPACT_MIN_WIDTH = 300;
// Price column on the compact canvas: axis labels, with the price tags
// right-aligned inside it (a 9-character NDX tag is ~67 units).
const COMPACT_AXIS_W = 68;

/**
 * The compact canvas for a card `width` CSS px wide. Portrait screens get a
 * tall board (about 1.3× as tall as wide — a phone has height to spare and the
 * price pane is what it is for); a phone turned to landscape has ~350px of
 * height, so there the board is short and wide. Keyed on orientation rather
 * than on the measured viewport height, which a phone's collapsing address bar
 * changes on every scroll.
 *
 * `fillHeight` is the full-screen board, where the page no longer scrolls and
 * the measured space under the toolbar is the height to draw.
 */
function compactCanvas(width: number, landscape: boolean, fillHeight: number | null = null): ChartCanvas {
  const VW = Math.max(COMPACT_MIN_WIDTH, Math.round(width));
  const VH =
    fillHeight != null
      ? Math.max(300, Math.round(fillHeight))
      : landscape
        ? Math.min(420, Math.max(330, Math.round(VW * 0.62)))
        : Math.min(640, Math.max(400, Math.round(VW * 1.3)));
  const DATE_AXIS_Y = VH - 7;
  const TIME_AXIS_Y = VH - 21;
  const VOL_BOTTOM = VH - 34;
  const VOL_TOP = VOL_BOTTOM - 48;
  const PRICE_BOTTOM = VOL_TOP - 16;
  const RAIL_RIGHT = VW - 4;
  const RAIL_LEFT = RAIL_RIGHT - Math.round(Math.min(110, Math.max(58, VW * 0.17)));
  const PLOT_RIGHT = RAIL_LEFT - COMPACT_AXIS_W;
  return {
    compact: true,
    VW,
    VH,
    // Room for the regime caption; the OHLC readout sits above the canvas
    // rather than over it on this canvas.
    PAD_TOP: 26,
    PRICE_BOTTOM,
    VOL_TOP,
    VOL_BOTTOM,
    TIME_AXIS_Y,
    DATE_AXIS_Y,
    PLOT_LEFT: 6,
    PLOT_RIGHT,
    INNER_PAD_X: 6,
    PAD_RIGHT: 12,
    RAIL_LEFT,
    RAIL_RIGHT,
    PLOT_RIGHT_NO_RAIL: RAIL_RIGHT - COMPACT_AXIS_W,
    AXIS_LABEL_GAP: 5,
  };
}

// View window (zoom + pan). We keep a deep pool of bars in memory and show a
// movable slice of it; the price axis auto-fits whatever is visible until the
// reader first zooms or pans, and then holds still (see `pinnedAxis`).
const POOL = 400; // bars retained for panning
const DEFAULT_COUNT = 90; // bars shown in the default, live-following view
// The compact canvas has ~270 units of tape against the desktop board's ~990,
// so it opens on fewer bars (five hours of 5-minute candles) — each candle
// stays a readable few px wide. Pinch or the Time buttons widen it.
const COMPACT_DEFAULT_COUNT = 60;
const MIN_COUNT = 18; // most zoomed-in (time)
const ZOOM_FACTOR = 1.2;
// Vertical (price-axis) zoom. `zoom` is the fraction of the base price range
// shown (the auto-fit, or the window held once the reader took over): <1
// stretches the candles (zoom in), >1 scrunches them (more range in the same
// height). `center` is null until the reader pans vertically, then the price
// they dragged to.
const PRICE_ZOOM_MIN = 0.15;
const PRICE_ZOOM_MAX = 8;
const DEFAULT_PRICE_VIEW: { zoom: number; center: number | null } = { zoom: 1, center: null };
// Ribbon colors — neon orbs: a saturated hue blooms around each orb (blurred
// copy underneath) and a hot, near-white rim sits on top; the body is a
// bright mix of the two. Sign keeps the ladder's warm (dealer long gamma) /
// cool (short gamma) convention. Tokens live in globals.css with per-theme
// values; the fallbacks are the dark-theme neon set.
const RIBBON_POS_GLOW = "var(--ribbon-pos-glow, #FFB300)";
const RIBBON_POS_CORE = "var(--ribbon-pos-core, #FFF1B8)";
const RIBBON_NEG_GLOW = "var(--ribbon-neg-glow, #7C6CFF)";
const RIBBON_NEG_CORE = "var(--ribbon-neg-core, #E4E0FF)";
const RIBBON_POS_BODY = `color-mix(in srgb, ${RIBBON_POS_CORE} 45%, ${RIBBON_POS_GLOW})`;
const RIBBON_NEG_BODY = `color-mix(in srgb, ${RIBBON_NEG_CORE} 45%, ${RIBBON_NEG_GLOW})`;
// Bloom strength per magnitude tier (the crisp orb itself uses
// RIBBON_TIER_OPACITY from core/gexRibbons).
const RIBBON_GLOW_OPACITY: Record<"strong" | "mid" | "weak", number> = { strong: 0.5, mid: 0.25, weak: 0.1 };
// Blur radius of the bloom, in viewBox units (~2 CSS px at typical widths).
const RIBBON_GLOW_BLUR = 2.8;
// User-adjustable opacity multiplier over every ribbon channel (body, bloom,
// rim). 1 is the tuned look; the default sits a notch under it so the tape
// leads by default and a reader who wants the ribbons louder can turn them up.
const RIBBON_OPACITY_DEFAULT = 0.9;
const RIBBON_OPACITY_MIN = 0.1;
const RIBBON_OPACITY_MAX = 1.5;
const clampRibbonOpacity = (v: number) => Math.min(RIBBON_OPACITY_MAX, Math.max(RIBBON_OPACITY_MIN, v));
// The reading guide behind the legend's info icon — every visual channel of
// the ribbons, in the order a reader meets them: what an orb is, then height,
// opacity, color, and how a lane evolves.
//
// How a lane evolves: the positions behind it are fixed for the session (each
// orb is gamma \u00d7 open interest, and open interest is the prior close's), so
// intraday a lane moves with gamma, which peaks at the money. It swells as
// price nears the strike; that is not new positioning arriving.
const RIBBON_GUIDE =
  "GEX ribbons: every strike is a horizontal lane, and every bar drops one orb in it. " +
  "HEIGHT is that strike's net dealer gamma in the bar's 5-minute analytics bucket, as a share of the heaviest " +
  "strike on screen\u00a0- an orb never exceeds its lane and is capped so zooming the price axis does not balloon it. " +
  "OPACITY steps with the same share: faint below 15%, medium to 50%, solid above; orbs under 5% are not drawn. " +
  "COLOR is the sign: gold means dealers are net LONG gamma at the strike (they sell into strength and buy weakness " +
  "there\u00a0- a magnet and a brake), violet means net SHORT (they chase\u00a0- an accelerant). " +
  "A fat lane that persists all session is a wall. The positions behind a lane are fixed through the session " +
  "(open interest updates once a day, after the close), so what moves it intraday is gamma, which peaks at the money: " +
  "a lane swells as price nears its strike and thins as price leaves. A fat lane right at price is a strike whose " +
  "hedging is most active now, not new positioning arriving. A lane that changes color is a strike whose long- and " +
  "short-gamma contracts are close to balanced, tipping as their gammas shift. " +
  "Hover a bar on a lane to read the exact strike and value. " +
  "History covers the polled strike window, so earlier bars stay blank. " +
  "The Opacity slider under Ribbons in the Layers panel scales the overall opacity.";

// ── Layers ── what the Layers panel (components/ChartLayersPanel) lists, in
// the order it lists them: one switch per overlay. The labels are on-screen
// names, and the help guide's overlay table is keyed by them, so every entry
// here must have a row and a section there (tests/gammaTerminalGuide.test.ts).
// Which entries a surface shows, and which of those apply to the symbol and
// timeframe on screen, is decided per instance (see `layerGroups`).
type LayerGroupKey = "levels" | "structure" | "studies" | "chart";
interface LayerDef {
  key: ChartOverlayKey;
  label: string;
  /** One line on what the layer draws, under its name in the panel. */
  hint: string;
  color: string;
  group: LayerGroupKey;
}
const LAYER_ROWS: ReadonlyArray<LayerDef> = [
  { key: "levels", label: "Gamma Levels", hint: "The Gamma Flip, Call Wall and Put Wall", color: "var(--color-flip)", group: "levels" },
  { key: "maxPain", label: "Max Pain", hint: "Where option holders collect the least", color: "var(--color-maxpain)", group: "levels" },
  { key: "king", label: "GEX King", hint: "The heaviest gamma strike in the chain", color: "var(--color-king)", group: "levels" },
  { key: "pin", label: "Pin Strike", hint: "Today's pin strike and its strength", color: "var(--color-pin)", group: "levels" },
  { key: "ribbons", label: "Ribbons", hint: "Each strike's gamma through time", color: RIBBON_POS_GLOW, group: "structure" },
  { key: "regime", label: "Regime", hint: "Long- and short-gamma shading", color: "var(--color-accent-hot)", group: "structure" },
  { key: "vwap", label: "VWAP", hint: "The session's volume-weighted price", color: "var(--color-hazy)", group: "studies" },
  { key: "ema", label: "EMAs", hint: "Exponential moving averages of the close", color: "var(--color-ema-1)", group: "studies" },
  { key: "centroids", label: "Centroids", hint: "Where today's call and put trading sits", color: "var(--color-bull)", group: "studies" },
  { key: "expectedRange", label: "Expected Range", hint: "The ±1σ move implied volatility prices", color: "var(--color-info)", group: "studies" },
  { key: "sessionLevels", label: "PD/PM Levels", hint: "Prior-day and pre-market highs and lows", color: "var(--text-secondary)", group: "studies" },
  { key: "barTimer", label: "Bar Timer", hint: "Time left in the current candle", color: "var(--color-accent-hot)", group: "chart" },
];
// The inline gamma rail's switch. Not on the Gamma Terminal, which draws the
// rail in its Strike Panel instead (the guide covers it there).
const RAIL_LAYER: LayerDef = { key: "rail", label: "Gamma Rail", hint: "Dealer gamma at each price, beside the tape", color: "var(--color-bull)", group: "structure" };
// The pane under the tape. The guide covers it in its own section.
const VOLUME_LAYER: LayerDef = { key: "volume", label: "Volume", hint: "The volume pane under the candles", color: "var(--color-bull)", group: "chart" };
// One switch per line in place of Gamma Levels, on a surface that asks for it
// (`splitGammaLevels`: the Fuseline Radar, which has its own guide).
const SPLIT_LEVEL_LAYERS: ReadonlyArray<LayerDef> = [
  { key: "flipLine", label: "Gamma Flip", hint: "Where dealer gamma changes sign", color: "var(--color-flip)", group: "levels" },
  { key: "callWallLine", label: "Call Wall", hint: "The strike with the most call gamma", color: "var(--color-bear)", group: "levels" },
  { key: "putWallLine", label: "Put Wall", hint: "The strike with the most put gamma", color: "var(--color-bull)", group: "levels" },
];
const LAYER_GROUP_TITLES: Record<LayerGroupKey, string> = {
  levels: "Dealer levels",
  structure: "Gamma structure",
  studies: "Studies",
  chart: "Chart",
};
// Why a layer can't be drawn in the public, ~15-minute-delayed snapshot.
const LIVE_ONLY = "Live only";

// ── Gamma-by-strike rail view ── the rail draws either the smoothed net
// silhouette (default, existing behavior) or discrete per-strike bars: NET
// (one signed bar), SPLIT (separate call + put bars) or COMBINED (split bars
// plus a net overlay), mirroring the GEX Strike Profile chart.
type RailMode = "silhouette" | "net" | "split" | "combined";
interface RailStrike {
  price: number;
  callGex: number;
  putGex: number;
  netGex: number;
  // Open interest at the strike, in contracts. The bars never draw it; the
  // strike panel's hover card reads it.
  callOi: number | null;
  putOi: number | null;
}
const RAIL_STORAGE_KEY = "zg.gammaChart.rail.v1";
// Net-overlay bar color for "combined" mode — violet, distinct from bull/bear.
const NET_BAR_COLOR = "#7C3AED";
// Base opacity every rail bar (and every expiry segment within one) is drawn at.
const RAIL_BAR_OPACITY = 0.85;
// Below this per-strike vertical slot (px) the on-bar $ labels are suppressed;
// zoom the price axis to spread the strikes apart and they reappear.
const RAIL_LABEL_MIN_SLOT = 12;
// The strike panel's strike axis: label type size, the least distance between
// two labels (the axis steps to every 2nd / 5th / 10th... strike below it), and
// the strike spacing below which the unlabeled strikes lose their minor ticks.
// All in chart y-units, which the panel's viewBox shares.
const STRIKE_AXIS_FONT = 8.5;
const STRIKE_AXIS_MIN_GAP = 16;
const STRIKE_AXIS_MINOR_MIN_SLOT = 4;
// Expirations the strike panel's hover card names before folding the rest into
// one "+N later" row. The card has to fit in half the panel, which is what
// lets it always sit clear of the strike it describes.
const PANEL_CARD_EXPIRY_ROWS = 3;
// The flip status chip is drawn a touch translucent. Its label's ink is shaded
// for this opacity, so the two have to come from the same number.
const FLIP_CHIP_OPACITY = 0.9;

// ── Numeric helpers (shared shape with UnderlyingCandlesChart) ───────────────
function niceStep(value: number): number {
  if (value <= 0 || !Number.isFinite(value)) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  const norm = value / exp;
  if (norm < 1.5) return 1 * exp;
  if (norm < 3) return 2 * exp;
  if (norm < 7) return 5 * exp;
  return 10 * exp;
}

interface NiceAxis {
  ticks: number[];
  step: number;
}

function niceAxis(min: number, max: number, targetTicks: number): NiceAxis {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return { ticks: [Number.isFinite(min) ? min : 0], step: 1 };
  }
  const step = niceStep((max - min) / Math.max(1, targetTicks - 1));
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const count = Math.max(1, Math.round((niceMax - niceMin) / step) + 1);
  const ticks: number[] = [];
  for (let i = 0; i < count; i++) ticks.push(niceMin + i * step);
  return { ticks, step };
}

// SPY, QQQ and SPX all trade in cents, so every price readout uses two
// decimals. Rounding to whole dollars (as a $1+ tick step would imply)
// collapses a sub-dollar candle's O/H/L/C onto a single integer and reads as
// broken — the axis grid can be coarse, but the numbers a trader reads cannot.
function fmtPrice(p: number): string {
  return p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtVol(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}K`;
  return `${Math.round(v)}`;
}

// Net cumulative volume is a signed quantity, and a "+" is what separates
// "buyers are up 1.2M contracts on the day" from a plain volume count.
function fmtVolSigned(v: number): string {
  return `${v >= 0 ? "+" : "−"}${fmtVol(Math.abs(v))}`;
}

function fmtGex(v: number): string {
  const abs = Math.abs(v);
  const sign = v >= 0 ? "+" : "−";
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

// The exact instant a quote is "as of", rendered to the second in ET. Both the
// live and the ~15-min-delayed views show this so it's unambiguous how fresh
// the headline price is (the delayed view's headline is intentionally stale, so
// the timestamp is what tells a visitor it's from ~15 min ago, not right now).
// The timeZone + locale are pinned, so server and client format identically —
// no hydration mismatch on the delayed (server-rendered) snapshot.
function fmtEtStamp(ts: string | null | undefined): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return (
    d.toLocaleString("en-US", {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }) + " ET"
  );
}

// Wall-clock time (to the second, ET) for the LIVE view's "updated …" line.
// The streamed quote's own `timestamp` is minute-aligned (always :00), so
// rendering it makes a real-time feed look like it only ticks once a minute.
// Instead we stamp the instant each fresh tick lands on the client, which
// advances every second the tape is moving — honestly conveying "live".
function fmtEtClock(d: Date | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  return (
    d.toLocaleTimeString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }) + " ET"
  );
}

function aggregateBars(data: Bar[], bucketMinutes: number, maxPoints: number, gridOffsetMs = 0): Bar[] {
  if (data.length === 0) return [];
  const sorted = [...data].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  const buckets = new Map<number, Bar[]>();
  sorted.forEach((bar) => {
    const t = new Date(bar.timestamp).getTime();
    const bucket = candleStartMs(t, bucketMinutes, gridOffsetMs);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket)!.push(bar);
  });
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(-maxPoints)
    .map(([bucket, bars]) => {
      const upVolume = bars.reduce((s, b) => s + b.upVolume, 0);
      const downVolume = bars.reduce((s, b) => s + b.downVolume, 0);
      return {
        timestamp: new Date(bucket).toISOString(),
        open: bars[0].open,
        close: bars[bars.length - 1].close,
        high: Math.max(...bars.map((b) => b.high)),
        low: Math.min(...bars.map((b) => b.low)),
        volume: upVolume + downVolume,
        upVolume,
        downVolume,
      };
    });
}

interface ProfilePoint {
  price: number;
  gex: number;
}

/**
 * A frozen, server-fetched view of everything the chart needs. Passed to the
 * chart for the public "delayed" mode: when present, the component renders from
 * it and does ZERO client-side fetching (all live hooks are disabled), so a
 * public visitor can never pull real-time data off the wire. Built on the
 * server from `serverApiGetDelayed` reads, which the backend answers with data
 * at least 15 minutes old.
 */
/** The terminal headline's futures chip — shared by the display-swap badge and
 *  the contract chip that replaces it on a natively-served ES / NQ chart, so
 *  the two never differ in shape. */
const FUTURES_CHIP_STYLE: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: "0.04em",
  color: "var(--color-brand-coral)",
  border: "1px solid var(--color-brand-coral)",
  borderRadius: 3,
  padding: "1px 5px",
  lineHeight: 1.4,
};

/** The crosshair readout card's box. The tape's card and the strike panel's
 *  card share it, so the two readouts on the terminal look like one. */
const READOUT_CARD_STYLE: CSSProperties = {
  background: "var(--color-chart-tooltip-bg)",
  border: "1px solid var(--color-chart-tooltip-border)",
  borderRadius: "var(--radius-control)",
  boxShadow: "var(--shadow-pop)",
  padding: "9px 11px",
};

export interface ChartSnapshot {
  symbol: string;
  timeframe: ChartTimeframe;
  generatedAt: string | null;
  bars: PriceBar[];
  quote: {
    close: number | null;
    session: string | null;
    timestamp: string | null;
    display_source?: string | null;
    data_symbol?: string | null;
    futures_close?: number | null;
    futures_reference_close?: number | null;
    data_contract?: string | null;
    data_contract_expiry?: string | null;
  } | null;
  sessionCloses: SessionClosesData | null;
  gamma: { flip: number | null; callWall: number | null; putWall: number | null; maxPain: number | null; netGexAtSpot: number | null };
  /** Cumulative GEX-profile curve (fallback rail source). */
  profile: ProfilePoint[];
  /** Per-strike net gamma for the delayed rail, so the public view draws the
   *  same net-gamma-by-strike density the live/rewind rail does. */
  strikes?: StrikeProfileStrike[] | null;
  /** Expirations the API left out of `strikes` because they expired at the
   *  close (ISO dates; core/expiredAtClose). Empty / absent during the session. */
  strikesExpiredExcluded?: string[] | null;
  vwap: number | null;
}

/**
 * Where the tape sits on screen, in CSS px from the top edge of the chart card,
 * reported through `onGeometry` so a surface mounting instruments beside the
 * chart (the Gamma Terminal's ladders) can pin its rows to the same y. Measured
 * from the rendered SVG, not derived: the viewBox scales with the container.
 */
export interface ChartGeometry {
  /** Top / bottom of the price plot band. */
  plotTop: number;
  plotBottom: number;
  /** y of the live spot price, null when spot is unknown. */
  spotY: number | null;
  /** Rendered height of the whole chart card. */
  height: number;
}

/** The chart's replay clock, reported through `onRewind` so instruments beside
 *  the chart (the Gamma Terminal's ladders) can show the book as of the same
 *  moment. `time` is the clock in ms while rewinding, null when live. */
export interface RewindState {
  active: boolean;
  time: number | null;
}

// ── Component ────────────────────────────────────────────────────────────────
export default function GammaTerminalChart({
  className = "",
  snapshot = null,
  delayed: delayedProp = false,
  hideRail = false,
  centerPriceOnSpot = false,
  storageScope,
  overlayDefaults,
  onGeometry,
  onRewind,
  strikePanelTarget = null,
  strikePanelBand = null,
  railControlsTarget = null,
  railWidth = null,
  onRailWidthChange,
  sideColumn = null,
  forceOffOverlays,
  splitGammaLevels = false,
  hideStandardLevels = false,
  hideLevelNames = false,
  extraLevels,
  extraBands,
  fitPrices,
  tall = false,
  hideSymbolPicker = false,
  fullscreenWithoutRail = false,
  fourMinuteCandles = false,
}: {
  className?: string;
  snapshot?: ChartSnapshot | null;
  /** Force delayed (public) mode even without a snapshot, so a failed snapshot
   *  fetch degrades to an empty delayed chart rather than live client polling. */
  delayed?: boolean;
  /** Terminal mode: drop the gamma-structure rail column (a ladder beside the
   *  chart carries that information) and give its width to the tape. */
  hideRail?: boolean;
  /** Hold the live spot at the vertical center of the tape, so instruments
   *  beside the chart that are centered on spot line up with it. */
  centerPriceOnSpot?: boolean;
  /** Suffix for the persisted view preferences, so a surface with its own
   *  defaults never rewrites /chart's saved view (or the reverse). */
  storageScope?: string;
  /** Overlay defaults for this surface; a saved view still wins after hydration. */
  overlayDefaults?: Partial<OverlayState>;
  /** Receives the tape's on-screen geometry whenever it changes. */
  onGeometry?: (geometry: ChartGeometry) => void;
  /** Receives the replay clock whenever rewind starts, moves, or ends. */
  onRewind?: (state: RewindState) => void;
  /**
   * Draw the gamma-structure rail HERE instead of inside the chart's own SVG.
   *
   * The Gamma Terminal keeps one layout — tape on the left, a panel beside it —
   * and lets the reader choose what the panel holds: two gamma ladders, or this
   * rail. So the rail has to leave the chart's right-hand column and become a
   * panel of its own, WITHOUT leaving the component: every number it draws
   * (the live bucket vs the rewound one vs the delayed snapshot, the expiry
   * scope, the per-expiration split) is derived here, and a second component
   * re-deriving it is a second chance to disagree with the tape it sits beside.
   *
   * So the chart portals the rail into the element the page gives it. The page
   * owns where that element sits — it positions it across the tape's own price
   * band, so a strike's bar is level with that price on the candles — and the
   * chart owns what is drawn in it and at what scale. The rail's x geometry
   * becomes per-instance (see `railCenter` / `railHalf`): inline it spans its
   * old column, in a panel it spans the element, with the viewBox shaped to the
   * element's aspect so nothing is stretched.
   *
   * Null (the default) keeps the rail inline, which is what /dashboard,
   * /my-dashboard and the public gamma-levels pages still mount.
   */
  strikePanelTarget?: HTMLElement | null;
  /**
   * Where the chart's price band sits inside `strikePanelTarget`, in CSS px
   * from that element's top — `top` to the tape's first price, `height` for
   * the band itself.
   *
   * This is what ties the panel to the tape: one px-per-price scale is derived
   * from it and used for the whole element, so a strike lands at exactly the
   * height that price has on the candles. The element is taller than the band
   * (it fills its card, while the band is only as tall as the tape, which
   * starts below the chart's header), and that surplus is not padding: the
   * panel keeps the same scale through it and draws the strikes that sit just
   * above and just below the visible tape, which is precisely where the wall
   * you are about to run into tends to be.
   *
   * Null — a stacked layout, with no chart band beside it to match — falls back
   * to fitting the visible price domain to the element.
   */
  strikePanelBand?: { top: number; height: number } | null;
  /** Where to put the rail's own view controls (Silhouette / Net / Split /
   *  Combined + Labels) when the rail is panelled — they belong on the panel,
   *  not on the toolbar of a chart that is no longer drawing it. */
  railControlsTarget?: HTMLElement | null;
  /**
   * Width of the inline rail, in chart units (1 unit = 1 CSS px on any card
   * narrower than the 1360-unit board). Null keeps the canvas's own width.
   * Clamped to what leaves the tape room (see railWidthBounds).
   */
  railWidth?: number | null;
  /**
   * Makes the inline rail's left edge draggable, and receives the width the
   * reader lets go at (null when they put it back on the default, or
   * double-click the edge). Absent — every page but My Dashboard — there is no
   * handle and the rail is the canvas's own width.
   */
  onRailWidthChange?: (width: number | null) => void;
  /**
   * Draw THIS in the inline rail's column instead of the gamma rail: a
   * surface's own per-strike instrument (the Fuseline Radar's ladder) on the
   * chart's exact price scale, so it follows every zoom and pan and goes to
   * full screen with the tape. The rail, its switch and its view controls stand
   * down. Null (the default) keeps the rail.
   */
  sideColumn?: ((ctx: ChartSideColumnContext) => ReactNode) | null;
  /** Overlays held off on this surface, with their Layers switches removed. */
  forceOffOverlays?: ReadonlyArray<ChartOverlayKey>;
  /** One switch each for the flip, call wall and put wall instead of "Gamma Levels". */
  splitGammaLevels?: boolean;
  /** Hide the standard levels (flip, walls, max pain, pin, VWAP) whatever their switches say. */
  hideStandardLevels?: boolean;
  /** Hide the levels' name chips; the right-axis price tags stay. */
  hideLevelNames?: boolean;
  /** Extra levels drawn like the standard ones: line, chip and axis tag. */
  extraLevels?: ReadonlyArray<ChartExtraLevel>;
  /** Extra shaded bands under the tape. */
  extraBands?: ReadonlyArray<ChartExtraBand>;
  /** Prices the auto-fit always keeps on screen (a surface's own key levels). */
  fitPrices?: ReadonlyArray<number>;
  /** About twice the standard height, for more room between price levels. */
  tall?: boolean;
  /** Show the symbol as a plain title, not the symbol switcher, on a surface that pins the symbol itself. */
  hideSymbolPicker?: boolean;
  /** Keep Full screen when `hideRail` drops the column (no panel is left behind). */
  fullscreenWithoutRail?: boolean;
  /** Offer a 4-minute candle (built from 1-minute bars) and open on it. */
  fourMinuteCandles?: boolean;
}) {
  const delayed = delayedProp || !!snapshot;
  const live = !delayed;

  // ── Canvas ── desktop board or compact (see ChartCanvas). Chosen from the
  // card's measured width, so it is decided on the client: the server and the
  // first client render both draw the desktop board, and a layout effect swaps
  // in the compact one before the browser paints. On a phone the unmeasured
  // board is kept invisible by CSS until then (.zg-gc-canvas in globals.css),
  // so it never flashes at 3px text.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const setRootNode = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    setRootEl(el);
  }, []);
  const [box, setBox] = useState<{ w: number; landscape: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!rootEl) return;
    const measure = () => {
      const w = rootEl.clientWidth;
      const landscape = window.innerWidth > window.innerHeight;
      setBox((cur) => (cur && Math.abs(cur.w - w) < 1 && cur.landscape === landscape ? cur : { w, landscape }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(rootEl);
    window.addEventListener("orientationchange", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("orientationchange", measure);
    };
  }, [rootEl]);
  // ── Full screen ── The card's own element lifts over the page (see
  // hooks/useChartFullscreen), so zoom, pan and layers carry over, and the
  // board is drawn at the window's size: the width measured above, and the
  // height the chart body is left once the toolbar and footer rows have
  // theirs. The body is a flex child sized by the window, not by the board,
  // so measuring it cannot feed back into itself.
  const fullscreen = useChartFullscreen();
  const fsActive = fullscreen.active;
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const svgWrapRef = useRef<HTMLDivElement | null>(null);
  const [fillH, setFillH] = useState<number | null>(null);
  // The card's height as it sat in the page, held open while it is lifted so
  // the page underneath keeps its length (and its scroll position).
  const [restingH, setRestingH] = useState(0);
  const toggleFullscreen = () => {
    if (!fsActive) setRestingH(rootRef.current?.offsetHeight ?? 0);
    fullscreen.toggle();
  };
  // Height of whatever sits above the board inside the body: the compact
  // canvas's OHLC strip, which wraps to a second line with the session levels.
  const [stripH, setStripH] = useState(0);
  useLayoutEffect(() => {
    if (!fsActive || !bodyEl) return;
    const measure = () => {
      const top = svgWrapRef.current?.offsetTop ?? 0;
      setStripH((cur) => (cur === top ? cur : top));
      const h = Math.floor(bodyEl.clientHeight - top);
      if (h > 0) setFillH((cur) => (cur === h ? cur : h));
    };
    measure();
    // The body for the window's share; its children for a strip that wraps.
    const ro = new ResizeObserver(measure);
    ro.observe(bodyEl);
    for (const child of Array.from(bodyEl.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [fsActive, bodyEl]);
  const fill = fsActive ? fillH : null;
  const isMobile = useIsMobile();
  const coarsePointer = useCoarsePointer();
  // A phone or touch screen: the gesture grammar and the touch copy apply.
  const touchUi = isMobile || coarsePointer;
  // A surface's forced-off overlays, applied over the defaults AND over any
  // restored preference, so a saved "ribbons on" from another visit cannot
  // bring back a layer this surface has no switch for.
  const forcedOffKey = (forceOffOverlays ?? []).join(",");
  const forcedOff = useMemo(
    () => Object.fromEntries((forcedOffKey ? forcedOffKey.split(",") : []).map((k) => [k, false])) as Partial<OverlayState>,
    [forcedOffKey],
  );
  const isForcedOff = (k: ChartOverlayKey) => forcedOff[k] === false;
  const [overlays, setOverlays] = useState<OverlayState>(() => ({ ...DEFAULT_OVERLAYS, ...overlayDefaults, ...forcedOff }));
  const baseCanvas = useMemo(() => {
    if (!box || box.w <= 0) return DESKTOP_CANVAS;
    if (box.w < (touchUi ? COMPACT_MAX_WIDTH : DESKTOP_MIN_WIDTH)) {
      // A phone's board already spans the screen, and its toolbar rows take a
      // good share of the height: full screen only ever makes it taller, and
      // a window too short for that scrolls the layer instead.
      const resting = compactCanvas(box.w, box.landscape);
      const want = fill ?? (tall ? resting.VH * 2 : null);
      return want != null && want > resting.VH ? compactCanvas(box.w, box.landscape, want) : resting;
    }
    // Tall: the full-screen board's stacking at twice the resting height, so
    // the extra room goes to the price pane, not the volume pane or the axes.
    if (fill == null && tall) return desktopCanvas(box.w, desktopCanvas(box.w).VH * 2);
    return desktopCanvas(box.w, fill);
  }, [box, touchUi, fill, tall]);
  // Volume off: the pane (and the gap above it) collapses onto its bottom edge
  // and the price pane grows down to fill it, so hiding volume gives the tape
  // the room rather than leaving a blank strip.
  const volumeCanvas = useMemo(
    () => (overlays.volume ? baseCanvas : { ...baseCanvas, PRICE_BOTTOM: baseCanvas.VOL_BOTTOM, VOL_TOP: baseCanvas.VOL_BOTTOM }),
    [baseCanvas, overlays.volume],
  );
  // A dragged rail width (the dashboard tile's, or the live width mid-drag)
  // moves the rail's left edge and the tape's right edge with it. Terminal
  // mode has no inline rail to size.
  const [railDragWidth, setRailDragWidth] = useState<number | null>(null);
  // Only while the inline rail is drawn: with the Gamma Rail overlay off, a
  // dragged width would hold open a blank column with no edge left to drag.
  const requestedRailWidth = hideRail
    ? null
    : sideColumn
      ? railWidth
      : !overlays.rail ? null : (railDragWidth ?? railWidth);
  const canvas = useMemo(
    () => (requestedRailWidth == null ? volumeCanvas : withRailWidth(volumeCanvas, requestedRailWidth)),
    [volumeCanvas, requestedRailWidth],
  );
  const {
    compact,
    VW,
    VH,
    PAD_TOP,
    PRICE_BOTTOM,
    VOL_TOP,
    VOL_BOTTOM,
    TIME_AXIS_Y,
    DATE_AXIS_Y,
    PLOT_LEFT,
    PLOT_RIGHT,
    INNER_PAD_X,
    PAD_RIGHT,
    RAIL_LEFT,
    RAIL_RIGHT,
    PLOT_RIGHT_NO_RAIL,
    AXIS_LABEL_GAP,
  } = canvas;
  const defaultCount = compact ? COMPACT_DEFAULT_COUNT : DEFAULT_COUNT;
  // The Layers panel (closed until asked for). It hangs from the header, over
  // the tape, and may use whatever height the card has below the header: the
  // card clips what overflows it, so the panel scrolls past that instead.
  const [layersOpen, setLayersOpen] = useState(false);
  const layersPanelId = useId();
  const [layersButton, setLayersButton] = useState<HTMLButtonElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const [layersMaxH, setLayersMaxH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const header = headerRef.current;
    if (!layersOpen || !root || !header) return;
    const measure = () => {
      const h = Math.max(80, Math.floor(root.clientHeight - header.offsetHeight - 14));
      setLayersMaxH((cur) => (cur === h ? cur : h));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    ro.observe(header);
    return () => ro.disconnect();
  }, [layersOpen]);
  const closeLayers = useCallback(
    (refocus: boolean) => {
      setLayersOpen(false);
      if (refocus) layersButton?.focus();
    },
    [layersButton],
  );

  // Per-instance plot geometry: without the rail the tape widens to where the
  // rail used to end and the axis / tag column moves out with it.
  const plotRight = hideRail ? PLOT_RIGHT_NO_RAIL : PLOT_RIGHT;
  const axisColX = plotRight + AXIS_LABEL_GAP;
  const axisRight = hideRail ? VW : RAIL_LEFT;
  // Where a price tag's RIGHT edge sits. The desktop board hangs its tags off
  // the plot edge, over the PAD_RIGHT gutter; the compact canvas has no width
  // for that gutter, so its tags ride inside the axis column instead, the way a
  // phone trading app draws them.
  const tagX = compact ? axisRight - 1 : axisColX - 6;
  const { symbol: ctxSymbol, setSymbol } = useTimeframe();
  const symbol = snapshot ? snapshot.symbol : ctxSymbol;
  // On a linked split board the price axis is shared with the other half — see
  // core/linkedPriceAxis. Null everywhere else, and every path below falls back
  // to this chart's own private `priceView` when it is.
  const priceLink = useLinkedPriceAxis();
  const linkedView = priceLink ? priceLink.view : null;
  // The window every linked chart on THIS symbol shares — the union of what
  // each would auto-fit to on its own. Null when unlinked, or when this chart
  // is the only one on its symbol (nothing to reconcile with).
  const linkedBase = priceLink ? priceLink.domains.get(symbol) ?? null : null;
  // Price tags are filled with a level's own colour, so their text is picked
  // per chip rather than from the theme's inverse ink.
  const chipInk = useChipInk();
  // Level names and the gamma bars' $ figures are painted in their own color,
  // shaded where a palette's color is too faint to read on the card.
  const levelInk = useLevelInk();
  const [timeframeState, setTimeframe] = useState<ChartTimeframe>(fourMinuteCandles ? "4min" : "5min");
  const timeframe = snapshot ? snapshot.timeframe : timeframeState;
  const [style, setStyle] = useState<PriceStyle>("candles");
  const [volumeMode, setVolumeMode] = useState<VolumeMode>("updown");

  // ── Where the rail is drawn ──────────────────────────────────────────────
  // Inline (the default) it occupies its own column inside the chart's SVG.
  // Panelled (`strikePanelTarget`) it is portalled out to an element the page
  // positions beside the tape, and the chart's own column is gone.
  const inPanel = !!strikePanelTarget;
  // The panel's pixel box, so the viewBox can be shaped to its aspect and the
  // bars are never stretched. Measured rather than assumed: the page sizes the
  // element from the chart's reported geometry, which moves with the layout.
  const [panelBox, setPanelBox] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const el = strikePanelTarget;
    // Nothing to measure, and nothing to clear: `panelBox` is only read while a
    // target exists, so a stale box is never drawn from.
    if (!el) return;
    // ResizeObserver fires once on observe, so the first measurement arrives
    // from the observer rather than from a synchronous setState in this body.
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setPanelBox((cur) =>
        cur && Math.abs(cur.width - r.width) < 0.5 && Math.abs(cur.height - r.height) < 0.5
          ? cur
          : { width: r.width, height: r.height },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [strikePanelTarget]);
  // The panel's viewBox, in the chart's own y units — which is the whole trick:
  // `yPrice` is then correct inside the panel with no adjustment at all, so a
  // strike is drawn at the height its price has on the tape.
  //
  // `u` is the one scale: chart y-units per CSS px, taken from the band the
  // page reports. Everything else follows from it, which is also why nothing is
  // ever stretched — width and height are converted by the same number, so the
  // viewBox always has the element's aspect.
  const PANEL_VB_H = PRICE_BOTTOM - PAD_TOP;
  const panelVb = (() => {
    if (!panelBox || panelBox.height <= 0) {
      return { y: PAD_TOP, h: PANEL_VB_H, w: RAIL_RIGHT - RAIL_LEFT };
    }
    if (strikePanelBand && strikePanelBand.height > 0) {
      const u = PANEL_VB_H / strikePanelBand.height;
      return { y: PAD_TOP - strikePanelBand.top * u, h: panelBox.height * u, w: Math.max(60, panelBox.width * u) };
    }
    // No band to match: fit the tape's price band to the element instead.
    return { y: PAD_TOP, h: PANEL_VB_H, w: Math.max(60, PANEL_VB_H * (panelBox.width / panelBox.height)) };
  })();
  // Where the inline rail's drag handle (onRailWidthChange) is centered. The
  // desktop board's rail ground starts 6 units left of the rail; the compact
  // canvas's price labels and tags run right up to that, so there the handle
  // sits on the rail's own edge instead, clear of them.
  const railHandleX = compact ? RAIL_LEFT : RAIL_LEFT - 6;
  // Inline, the rail is an overlay the reader toggles off. Panelled, it IS the
  // panel — the page's own view switch put it there, so an overlay switch that
  // could empty the panel would be a second, contradictory control.
  const railOn = inPanel || (overlays.rail && !hideRail && !sideColumn);
  // The strike panel's hover: the price under the pointer (snapped to a strike
  // at render, so the card keeps up with the book as it updates), where the
  // pointer sits in the panel, for placing the card, and whether a finger put
  // it there. Separate from the tape's crosshair: the panel has no bar under
  // the pointer, and the tape's readout has no business appearing because the
  // pointer is over the panel.
  const [panelHover, setPanelHover] = useState<{ price: number; x: number; y: number; w: number; h: number; touch: boolean } | null>(null);
  // Where a finger went down on the panel, so a swipe that scrolls the page is
  // not taken for a tap.
  const panelTapRef = useRef<{ x: number; y: number } | null>(null);
  // A new panel element (the view switched away and back) starts clean, or a
  // card pinned by a tap on the old one would reappear on the new one.
  const [panelHoverHost, setPanelHoverHost] = useState(strikePanelTarget);
  if (panelHoverHost !== strikePanelTarget) {
    setPanelHoverHost(strikePanelTarget);
    setPanelHover(null);
  }
  const [erHorizon, setErHorizon] = useState<HorizonKey>("daily");
  const [ribbonOpacity, setRibbonOpacity] = useState(RIBBON_OPACITY_DEFAULT);
  // The EMA lines' lengths and switches; the overlay switch (`overlays.ema`)
  // draws or hides all three.
  const [emaLines, setEmaLines] = useState<EmaLine[]>(() => EMA_DEFAULT_LINES.map((l) => ({ ...l })));
  const [hydrated, setHydrated] = useState(false);
  const [view, setView] = useState<{ count: number; offset: number }>({ count: DEFAULT_COUNT, offset: 0 });
  // The live view's bar count follows the canvas: when the compact canvas is
  // swapped in after measuring (or out again on a resize), an untouched view
  // takes that canvas's default. A view the reader has zoomed or panned is left
  // alone. Adjusted during render, like the symbol/timeframe reset below.
  const [viewDefault, setViewDefault] = useState(DEFAULT_COUNT);
  if (viewDefault !== defaultCount) {
    setViewDefault(defaultCount);
    setView((v) => (v.count === viewDefault && v.offset === 0 ? { count: defaultCount, offset: 0 } : v));
  }
  const [priceView, setPriceView] = useState<{ zoom: number; center: number | null }>(DEFAULT_PRICE_VIEW);
  // The base price window, held still once the reader has touched the view.
  // Null while the axis auto-fits, which it does only until the first zoom or
  // pan (time or price, by wheel, drag, pinch or button). That gesture pins the
  // window on screen at that moment, and from then on the price axis moves only
  // when the reader moves it: live ticks, a flip or wall that moves, spot
  // re-centering the terminal and a pan through time no longer re-scale it
  // under their hand. Reset, a double-click, and a new symbol or timeframe hand
  // it back to the auto-fit; a jump back to the live edge keeps it (see
  // keepLatestInHeldWindow). `priceView` applies on top of it, exactly as it
  // does on top of the auto-fit. Unlinked charts only: a linked board holds its
  // shared window in the link (core/linkedPriceAxis).
  const [pinnedAxis, setPinnedAxis] = useState<{ mid: number; half: number } | null>(null);
  // The zoom/pan actually on screen, wherever it is stored. Gesture handlers
  // read this so a drag on the half that ISN'T driving still starts from what
  // that half is showing.
  const effPriceZoom = priceLink ? (linkedView?.zoom ?? 1) : priceView.zoom;
  const priceIsManual = priceLink
    ? linkedView !== null
    : pinnedAxis !== null || priceView.center !== null || priceView.zoom !== 1;
  // Client-stamped instant of the latest live quote tick — drives the realtime
  // "updated HH:MM:SS ET" line (see fmtEtClock). Null until the first tick and
  // in delayed mode; never used server-side, so no hydration mismatch.
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<Date | null>(null);

  // ── Rewind (session replay) ── Live-only. When active the chart freezes at
  // `rewindTime` and shows price + dealer gamma "as it looked" then; playback
  // steps the anchor forward. The gamma structure comes from the strike-profile
  // timeseries (only fetched once rewind is entered, so it adds no idle load).
  const [rewindActive, setRewindActive] = useState(false);
  const [rewindTime, setRewindTime] = useState<number | null>(null);
  const [playbackActive, setPlaybackActive] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 4 | 8 | 16>(1);
  // Sticky preference, on by default: playback wraps back to the earliest
  // replayable bar at the live edge instead of stopping (kept across
  // enter/exit rewind).
  const [playbackLoop, setPlaybackLoop] = useState(true);
  // Vertical domain captured when rewind is entered. While rewinding we freeze
  // the y-axis to this instead of re-fitting to the scrubbed bars, so the price
  // scale never jumps as you scrub — the user still zooms/pans it by hand.
  const [frozenAxis, setFrozenAxis] = useState<{ mid: number; half: number } | null>(null);

  // ── Gamma-by-strike rail view ── mode (smoothed silhouette vs per-strike
  // bars), the on-bar $ labels toggle, and an expiration filter — an inline
  // GEX-by-strike profile matching the GEX Strike Profile chart. The delayed
  // snapshot ships the net silhouette but no per-strike call/put split and can't
  // refetch, so bar modes + the expiry filter are live-only (see effectiveRailMode).
  const [railMode, setRailMode] = useState<RailMode>("silhouette");
  const [railLabels, setRailLabels] = useState(false);
  // Expiration filter for the gamma-by-strike rail. Shared + persisted across
  // every expiration-filtering chart in the tab (see useSharedExpirations);
  // empty = all (aggregate the whole chain). The READ side is resolved further
  // down by useChartExpirations (reconciled to this chart's live expirations, so
  // a foreign/stale pick can't request a missing expiry); only the setter is
  // taken straight from the store, because the symbol-change reset below fires
  // during render, ahead of that call.
  const { selection: rawRailExpiries, setSelection: setRailExpiries } = useSharedExpirations();
  const effectiveRailMode: RailMode = live ? railMode : "silhouette";

  // Snap the view back to the live default whenever the instrument or timeframe
  // changes. This is the React-sanctioned "adjust state during render on a prop
  // change" pattern (same shape the data hooks use), so it needs no effect.
  const [viewKey, setViewKey] = useState(`${symbol}:${timeframe}`);
  if (viewKey !== `${symbol}:${timeframe}`) {
    setViewKey(`${symbol}:${timeframe}`);
    setView({ count: defaultCount, offset: 0 });
    setPriceView(DEFAULT_PRICE_VIEW);
    setPinnedAxis(null);
    setRewindActive(false);
    setRewindTime(null);
    setPlaybackActive(false);
    setFrozenAxis(null);
    setPanelHover(null);
  }

  // Clear the expiration filter when the instrument changes (a QQQ expiry is
  // meaningless for SPY); timeframe changes keep it (same option chain).
  //
  // The rolling 0DTE token is the exception, and survives: "whatever expires
  // today" means the same thing on every chain, so the reason for clearing does
  // not apply to it. Clearing it here would quietly widen a 0DTE board to the
  // whole chain the first time the user switched symbols.
  //
  // Not in a My Dashboard tile. There the symbol is often the tile's own pick
  // (a tile picks its underlying without moving the board), but the filter is
  // the board's — clearing it would reset every other tile on it. Nothing
  // needs the clear there anyway: the read side (useChartExpirations below)
  // reconciles the shared selection to this symbol's chain, so a date the new
  // chain doesn't list never reaches a request.
  const inDashboardWidget = useInDashboardWidget();
  // Full screen is for the chart standing on its own. A tile is sized by its
  // footprint and the board owns its corners, and the Terminal's chart works
  // with the panel beside it, which full screen would leave behind.
  const canFullscreen = !inDashboardWidget && (!hideRail || fullscreenWithoutRail) && !strikePanelTarget;
  const [railExpSym, setRailExpSym] = useState(symbol);
  if (railExpSym !== symbol) {
    setRailExpSym(symbol);
    if (!inDashboardWidget && !selectionIsRollingZeroDte(rawRailExpiries)) setRailExpiries([]);
  }

  // Persisted-preference keys. A surface that mounts this chart beside other
  // instruments (the Gamma Terminal) scopes them so its defaults — ribbons on,
  // no rail — never leak into /chart's saved view, and vice versa.
  const overlayKey = storageScope ? `${OVERLAY_STORAGE_KEY}.${storageScope}` : OVERLAY_STORAGE_KEY;
  const styleKey = storageScope ? `${STYLE_STORAGE_KEY}.${storageScope}` : STYLE_STORAGE_KEY;
  const volumeModeKey = storageScope ? `${VOLUME_MODE_STORAGE_KEY}.${storageScope}` : VOLUME_MODE_STORAGE_KEY;
  const erKey = storageScope ? `${ER_HORIZON_STORAGE_KEY}.${storageScope}` : ER_HORIZON_STORAGE_KEY;
  const railKey = storageScope ? `${RAIL_STORAGE_KEY}.${storageScope}` : RAIL_STORAGE_KEY;
  const ribbonOpacityKey = storageScope ? `${RIBBON_OPACITY_STORAGE_KEY}.${storageScope}` : RIBBON_OPACITY_STORAGE_KEY;
  const emaKey = storageScope ? `${EMA_STORAGE_KEY}.${storageScope}` : EMA_STORAGE_KEY;

  // Restore persisted view preferences once on mount. Server and the first
  // client render intentionally use the defaults; we only reconcile from
  // localStorage after mount so there is no hydration mismatch. The rule below
  // guards against cascading-render setState in effects, which is exactly (and
  // only) what this one-time hydration does on purpose.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const rawO = localStorage.getItem(overlayKey);
      if (rawO) setOverlays((cur) => ({ ...cur, ...JSON.parse(rawO), ...forcedOff }));
      const rawS = localStorage.getItem(styleKey);
      if (rawS === "candles" || rawS === "line" || rawS === "area") setStyle(rawS);
      const rawV = localStorage.getItem(volumeModeKey);
      if (rawV === "updown" || rawV === "net") setVolumeMode(rawV);
      const rawH = localStorage.getItem(erKey);
      if (rawH === "daily" || rawH === "weekly" || rawH === "monthly") setErHorizon(rawH);
      const rawA = localStorage.getItem(ribbonOpacityKey);
      if (rawA != null) {
        const parsed = parseFloat(rawA);
        if (Number.isFinite(parsed)) setRibbonOpacity(clampRibbonOpacity(parsed));
      }
      const rawR = localStorage.getItem(railKey);
      if (rawR) {
        const parsed = JSON.parse(rawR);
        if (parsed && typeof parsed === "object") {
          if (parsed.mode === "silhouette" || parsed.mode === "net" || parsed.mode === "split" || parsed.mode === "combined") {
            setRailMode(parsed.mode);
          }
          if (typeof parsed.labels === "boolean") setRailLabels(parsed.labels);
        }
      }
      const rawE = localStorage.getItem(emaKey);
      if (rawE) {
        try {
          setEmaLines(parseEmaLines(JSON.parse(rawE)));
        } catch {
          /* malformed: keep the default lines */
        }
      }
    } catch {
      /* ignore malformed prefs */
    }
    setHydrated(true);
  }, [overlayKey, styleKey, volumeModeKey, erKey, railKey, ribbonOpacityKey, emaKey, forcedOff]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(overlayKey, JSON.stringify(overlays));
    } catch {
      /* storage unavailable */
    }
  }, [overlays, hydrated, overlayKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(styleKey, style);
    } catch {
      /* storage unavailable */
    }
  }, [style, hydrated, styleKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(volumeModeKey, volumeMode);
    } catch {
      /* storage unavailable */
    }
  }, [volumeMode, hydrated, volumeModeKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(erKey, erHorizon);
    } catch {
      /* storage unavailable */
    }
  }, [erHorizon, hydrated, erKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(railKey, JSON.stringify({ mode: railMode, labels: railLabels }));
    } catch {
      /* storage unavailable */
    }
  }, [railMode, railLabels, hydrated, railKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(ribbonOpacityKey, String(ribbonOpacity));
    } catch {
      /* storage unavailable */
    }
  }, [ribbonOpacity, hydrated, ribbonOpacityKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(emaKey, JSON.stringify(emaLines));
    } catch {
      /* storage unavailable */
    }
  }, [emaLines, hydrated, emaKey]);

  const intervalMinutes = tfMinutes(timeframe);

  // ── Data ── Live mode polls the API; delayed mode renders a frozen server
  // snapshot and does zero client fetching (every hook disabled via `live`).
  // allow_futures only for NON-index symbols. ETFs (SPY/QQQ) trade extended
  // hours, so opting in returns their after-hours bars — the fix for "not live
  // after hours". Cash indexes (SPX/NDX) don't trade past the cash close and we
  // deliberately do NOT swap in their future: the chart just freezes at the
  // 16:00 ET close until the next cash session opens.
  const symbolIsIndex = isIndexSymbol(symbol);
  const { rows: liveRows, loading: liveLoading, error: liveError } = useMarketHistorical(symbol, fetchTimeframe(timeframe), !symbolIsIndex, live);
  const { data: quote } = useMarketQuote(symbol, 1000, live);
  const { data: liveSessionCloses } = useSessionCloses(symbol, 60000, quote?.session ?? null, live);
  // Prior-day high/low + pre-market high/low for the top row and the PD / PM
  // lines. ETFs only: cash indexes have no pre-market (the endpoint serves them
  // nulls), and on ES / NQ, which trade nearly around the clock, "pre-market"
  // and "the prior day" are not the windows these fields describe. Live only:
  // the endpoint is Basic-gated and the delayed snapshot does no client
  // fetching. The levels roll once a day at 04:00 ET and the pre-market pair
  // moves only while that session runs, so a minute's poll is plenty.
  const sessionLevelsSupported = live && !symbolIsIndex && !isFuturesSymbol(symbol);
  const { data: sessionLevelsData } = useSessionLevels(symbol, 60000, sessionLevelsSupported);
  const { data: gexProfile } = useGEXProfile(symbol, 10000, live);
  const { data: gexSummary } = useGEXSummary(symbol, 5000, live);
  const technicals = useTechnicals(symbol, live);
  // Expected-range band inputs. QQQ/NDX take VXN, SPX/SPY take VIX — the same
  // implied-vol mapping the Live Bulletin uses. Live-only: the delayed public
  // snapshot does zero client fetching, so the band simply hides there (exactly
  // as the Bulletin hides it when the vol index is unavailable). Not on a single
  // stock either, and not fetched: the index measures the market rather than
  // the name and would draw NVDA's band about half as wide as its options imply.
  const volIndex: "VIX" | "VXN" = volatilityIndexFor(symbol);
  const bandFromVolIndex = live && volIndexPricesSymbol(symbol);
  const { data: volGauge } = useApiData<VolatilityGaugeData>(
    `/api/market/volatility?ticker=${volIndex}`,
    { refreshInterval: bandFromVolIndex ? 30000 : 0, enabled: bandFromVolIndex },
  );
  const vix = bandFromVolIndex ? volGauge?.index ?? null : null;
  // Per-strike dealer gamma over time. Enabled for the whole live session (not
  // just rewind) so the live rail is drawn from the SAME per-strike source the
  // rewind rail uses — the two now read identically. Paused (no 1s tip poll)
  // while rewinding since we hold it frozen; polled otherwise so the live tip
  // stays fresh. Never enabled in delayed mode (the snapshot supplies strikes).
  // Pinned to 5-min buckets; anchors resolve by timestamp so they align with
  // candles of any timeframe. Seeding here also makes entering rewind instant.
  // Available expirations (future-dated, ascending) for the multi-select, the
  // reconciled selection, and the endpoint param — resolved by the shared hook
  // so the Playbook under the chart reads the exact same filtered book (and
  // shares this chart's strike-profile-timeseries cache entry).
  //
  // `railExpParam`: empty selection = all (aggregate the whole chain), else the
  // sorted, comma-joined set. Drives the rail bars and — when a subset is
  // chosen — the flip/walls, so the lines match the bars.
  const {
    available: availableExpiries,
    selection: effectiveRailExpiries,
    param: railExpParam,
    filtered: filteredExp,
  } = useChartExpirations(symbol, live);
  const { buckets: gexBuckets } = useStrikeProfileTimeseries(symbol, "5min", railExpParam, rewindActive, live);
  // Call / put centroids (core/flowCentroids). Live only, like the ribbons:
  // the delayed snapshot carries no flow history. Intraday only: a daily
  // candle spans a whole session the 5-minute rows only cover once.
  const centroidsOn = live && overlays.centroids && timeframe !== "1day";
  const { data: centroidRows } = useFlowCentroids(symbol, 30000, centroidsOn);
  // Wall strength for the wall chips, "CALL WALL · STRONG": the rating Wall
  // Alerts gives each wall, off the feed its page reads (core/wallAlerts
  // chartWallTier). It rates today's whole-chain walls as they stand now, so
  // it is asked for only when those are the walls drawn: not in the delayed
  // snapshot, not while rewinding, not under an Expiry filter, and not where
  // the walls or their names are switched off. The feed covers SPY, QQQ, SPX
  // and NDX; any other symbol finds no row and keeps the plain name.
  const wallsNamed =
    !hideStandardLevels && !hideLevelNames && (splitGammaLevels ? overlays.callWallLine || overlays.putWallLine : overlays.levels);
  const wallRatingsOn = live && !snapshot && !rewindActive && !filteredExp && wallsNamed;
  const { data: liveWalls } = useApiData<LiveWallsResponse>("/api/alerts/walls/live", { refreshInterval: 30_000, enabled: wallRatingsOn });

  const dataAll = snapshot ? snapshot.bars : liveRows;
  const loading = snapshot ? false : liveLoading;
  const error = snapshot ? null : liveError;
  const liveClose = snapshot ? snapshot.quote?.close ?? null : quote?.close ?? null;
  const session = snapshot ? snapshot.quote?.session ?? null : quote?.session ?? null;
  const quoteTs = snapshot ? snapshot.quote?.timestamp ?? null : quote?.timestamp ?? null;
  const sessionCloses = snapshot ? snapshot.sessionCloses : liveSessionCloses;
  // PDH · PDL · PDC · PMH · PML, as known at the moment on screen: the live
  // values, or while rewinding only what was known at the replay clock (see
  // core/sessionLevels). A rewind with no clock yet shows none rather than
  // borrowing the live ones.
  const sessionLevels = useMemo(
    () =>
      sessionLevelsSupported && !(rewindActive && rewindTime == null)
        ? chartSessionLevels({ levels: sessionLevelsData, closes: sessionCloses, asOf: rewindActive ? rewindTime : null })
        : [],
    [sessionLevelsSupported, sessionLevelsData, sessionCloses, rewindActive, rewindTime],
  );
  const sessionLinesOn = overlays.sessionLevels && sessionLevels.length > 0;
  // Overnight index→future display swap (see priceChange.ts / SessionBadge).
  // When active, the headline shows the FUTURE's price/change and the session
  // badge reads FUTURES — the "same spot" a cash-closed index would read CLOSED.
  // The chart candles + price marker deliberately stay on the cash tape.
  const displaySource = snapshot ? snapshot.quote?.display_source ?? null : quote?.display_source ?? null;
  const futuresSwap = displaySource === "futures";
  // ES / NQ only: the feed's own age. `session` describes the CME calendar, so
  // it reads "open" through the whole futures session and would light the LIVE
  // pill on top of a delayed feed. Freshness is a separate axis and the badge
  // has to read it, or the chart claims to be live while the header beside it
  // says the same tape is ten minutes old. Absent on every cash symbol.
  const feedStale = !snapshot && quote?.stale === true;
  // An old print always means "not live", but it only means "delayed" while
  // CME is trading: with the market closed the last print is old by
  // definition, so the chip reads CLOSED rather than "~190 MIN DELAY"
  // (futuresFeedBehind). The live dot and bar timer keep reading feedStale.
  const feedBehind = !snapshot && futuresFeedBehind(quote?.stale, session);
  const feedAgeSeconds = !snapshot && typeof quote?.data_age_seconds === "number"
    ? quote.data_age_seconds
    : null;
  const futuresTicker = futuresSwap
    ? (snapshot ? snapshot.quote?.data_symbol : quote?.data_symbol) ?? null
    : null;
  // Which CME contract the headline price is. Read off the quote on BOTH
  // futures paths — the overnight swap above and a natively-served ES / NQ
  // chart, which sets none of the swap fields — because "NQ 29,302.25" with no
  // contract beside it is exactly what readers were comparing against another
  // platform's different contract. Absent on every cash symbol, and on a
  // response that predates the field, in which case nothing extra renders.
  const contractCode =
    (snapshot ? snapshot.quote?.data_contract : quote?.data_contract) ?? null;
  const contractExpiry =
    (snapshot ? snapshot.quote?.data_contract_expiry : quote?.data_contract_expiry) ?? null;

  // Stamp the wall-clock instant each fresh live tick lands, so the header can
  // show a realtime "updated HH:MM:SS ET" that advances with the tape instead of
  // the streamed quote's minute-aligned (:00) timestamp. Keyed on the quote's
  // mutable fields so it re-stamps only when price/volume actually moves (the
  // poll fires ~every second in regular hours). Delayed mode renders a frozen
  // snapshot and is never stamped. Deliberate, self-limited setState-in-effect:
  // it fires at most at the ~1s tick cadence, not in a render cascade.
  const liveQuoteKey =
    live && quote ? `${quote.timestamp}|${quote.close}|${quote.high}|${quote.low}|${quote.volume ?? ""}` : null;
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (liveQuoteKey == null) return;
    setLiveUpdatedAt(new Date());
  }, [liveQuoteKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // A built candle takes several fetched bars, so the pool keeps that many
  // more of them: POOL candles either way.
  const fetchedPerCandle = Math.max(1, Math.round(intervalMinutes / tfMinutes(fetchTimeframe(timeframe))));
  const data = useMemo(() => dataAll.slice(-POOL * fetchedPerCandle), [dataAll, fetchedPerCandle]);

  // The bars' own contracts, which are per-row and can differ across the pool:
  // a multi-day futures range spanning a roll really does hold two contracts,
  // and the step in price where they meet is cost of carry rather than a market
  // move. Saying so on the chart is cheaper than answering "your chart has a
  // gap in it" once a quarter. Null on a single-contract range, which is the
  // ordinary case, and on every cash series.
  const contractRollNote = useMemo(
    () => seriesRollNote(summarizeSeriesContracts(data)),
    [data],
  );

  // ── Sub-interval bars for SMOOTH candle replay ── While rewinding a
  // candlestick chart, the current (right-edge) candle is rebuilt from the
  // next-finer interval up to the replay clock, so it grows sub-step by sub-step
  // instead of snapping in fully formed (the /replay technique, generalized to
  // every timeframe). Only fetched while it's needed: live + rewinding + candles
  // + a finer interval exists (1-min has none, so it replays per-candle).
  const subTf = SUB_INTERVAL[timeframe];
  const subEnabled = live && rewindActive && style === "candles" && subTf != null;
  const { rows: subRowsRaw } = useMarketHistorical(symbol, subTf ?? timeframe, !symbolIsIndex, subEnabled);
  const subBars = useMemo(() => {
    if (!subEnabled) return [] as Array<{ ms: number; open: number; high: number; low: number; close: number; up: number; down: number }>;
    const rows = omitOutOfHoursForSymbol(subRowsRaw || [], (d) => d.timestamp, symbol);
    return rows
      .map((d) => {
        const close = Number(d.close ?? d.price ?? 0);
        const open = Number(d.open ?? close);
        const high = Number(d.high ?? Math.max(open, close));
        const low = Number(d.low ?? Math.min(open, close));
        const volume = Number(d.volume ?? 0);
        const apiUp = d.up_volume ?? null;
        const apiDown = d.down_volume ?? null;
        const isUp = close >= open;
        const up = apiUp != null && apiDown != null ? Number(apiUp) : isUp ? volume : 0;
        const down = apiUp != null && apiDown != null ? Number(apiDown) : isUp ? 0 : volume;
        return { ms: new Date(d.timestamp).getTime(), open, high, low, close, up, down };
      })
      .filter((b) => Number.isFinite(b.ms))
      .sort((a, b) => a.ms - b.ms);
  }, [subEnabled, subRowsRaw, symbol]);

  // Stage 1 — normalize + aggregate history (expensive; independent of the tick).
  const historicalBars = useMemo(() => {
    // Daily bars are whole-session markers stamped at UTC midnight; filtering
    // them by intraday ET hours would drop every Monday (see
    // shouldOmitClosedMarketTimes). Only intraday series need the filter.
    const filtered = shouldOmitClosedMarketTimes(intervalMinutes)
      ? omitOutOfHoursForSymbol(data || [], (d) => d.timestamp, symbol)
      : data || [];
    const seed = filtered[0]?.close ?? filtered[0]?.price ?? 0;
    const normalized = filtered.reduce(
      (acc, d) => {
        const close = d.close ?? d.price ?? acc.prevClose;
        const open = d.open ?? acc.prevClose;
        const high = d.high ?? Math.max(open, close);
        const low = d.low ?? Math.min(open, close);
        const volume = d.volume ?? 0;
        const apiUp = d.up_volume ?? null;
        const apiDown = d.down_volume ?? null;
        const up = close >= open;
        const upVolume = apiUp !== null && apiDown !== null ? apiUp : up ? volume : 0;
        const downVolume = apiUp !== null && apiDown !== null ? apiDown : up ? 0 : volume;
        acc.rows.push({ timestamp: d.timestamp, open, high, low, close, volume: upVolume + downVolume, upVolume, downVolume });
        acc.prevClose = close;
        return acc;
      },
      { rows: [] as Bar[], prevClose: seed },
    );
    // Built candles are counted from the session open (core/candleGrid); the
    // API's own intervals keep the plain clock grid they have always used.
    const gridOffsetMs = timeframe === "4min" ? candleGridOffsetMs(4, isFuturesSymbol(symbol)) : 0;
    return aggregateBars(normalized.rows, intervalMinutes, POOL, gridOffsetMs);
  }, [data, intervalMinutes, symbol, timeframe]);

  // Stage 2 — overlay the live tick onto the tip bar, and open the next bar the
  // second a tick lands in it rather than when the next candle poll does
  // (core/liveTipCandle.ts). History stays authoritative: the next poll
  // replaces either. This is the full pool; the visible window is sliced from
  // it below. A new bar opens only where the historical bars would show one:
  // intraday, inside the symbol's trading hours.
  const quoteOpen = snapshot ? null : quote?.open ?? null;
  const quoteHigh = snapshot ? null : quote?.high ?? null;
  const quoteLow = snapshot ? null : quote?.low ?? null;
  const allBars = useMemo(() => {
    if (delayed || rewindActive || liveClose == null || !session || session === "closed") return historicalBars;
    const canOpenNext =
      shouldOmitClosedMarketTimes(intervalMinutes) && quoteTs != null && isWithinTradingHoursForSymbol(quoteTs, symbol);
    return overlayLiveTick(
      historicalBars,
      { close: liveClose, timestamp: quoteTs, open: quoteOpen, high: quoteHigh, low: quoteLow },
      intervalMinutes * 60 * 1000,
      canOpenNext,
    );
  }, [historicalBars, liveClose, session, quoteTs, quoteOpen, quoteHigh, quoteLow, intervalMinutes, symbol, delayed, rewindActive]);

  // ── Zoom + pan: derive the visible window from the view state. `offset` is
  // how many bars are hidden to the RIGHT of the view (0 = live edge, so the
  // window follows new bars). `count` is how many bars are visible.
  const total = allBars.length;
  // A view panned back in time stays on the bars it is showing. Counted from
  // the right, the same offset would slide the window one bar to the left under
  // the reader every time a bar printed, so each print widens the offset by the
  // bars that printed. The live edge (offset 0) still follows new bars. Adjusted
  // during render, like the symbol/timeframe reset above.
  const newestBarTs = total > 0 ? allBars[total - 1].timestamp : null;
  const [seenNewestBarTs, setSeenNewestBarTs] = useState(newestBarTs);
  if (seenNewestBarTs !== newestBarTs) {
    setSeenNewestBarTs(newestBarTs);
    const printed = barsPrintedSince(allBars, seenNewestBarTs);
    if (printed > 0) setView((v) => (v.offset > 0 ? { ...v, offset: v.offset + printed } : v));
  }
  const effCount = total === 0 ? 0 : clamp(view.count, MIN_COUNT, Math.max(MIN_COUNT, total));
  const maxOffset = Math.max(0, total - effCount);
  const effOffset = clamp(view.offset, 0, maxOffset);

  // ── Rewind window bounds ── The strike-profile timeseries only covers the
  // recent session(s). Index the buckets by time and find the earliest pool bar
  // it covers. Rewind may never go left of that bar (walls/flip/rail would have
  // no data there) nor so far that fewer than a full screen of candles remains —
  // so the SAME number of candles is always on screen at any zoom/interval.
  const gexByTs = useMemo(() => {
    const m = new Map<number, (typeof gexBuckets)[number]>();
    for (const b of gexBuckets) {
      const t = new Date(b.timestamp).getTime();
      if (Number.isFinite(t)) m.set(t, b);
    }
    return m;
  }, [gexBuckets]);
  const gexMinTs = useMemo(() => {
    let m = Infinity;
    for (const t of gexByTs.keys()) if (t < m) m = t;
    return Number.isFinite(m) ? m : null;
  }, [gexByTs]);
  const firstGexIdx = useMemo(() => {
    if (gexMinTs == null) return null;
    for (let i = 0; i < allBars.length; i++) {
      const t = new Date(allBars[i].timestamp).getTime();
      if (Number.isFinite(t) && t >= gexMinTs) return i;
    }
    return allBars.length > 0 ? allBars.length - 1 : null;
  }, [gexMinTs, allBars]);
  // Left bound for the rewind anchor (its right-edge bar index): keep a full
  // window of `effCount` candles AND stay within the GEX-covered range.
  const rewindMinIdx = Math.max(
    0,
    Math.min(Math.max(0, total - 1), Math.max(effCount - 1, firstGexIdx ?? effCount - 1)),
  );
  // How far back Rewind can actually go, as a clock time.
  //
  // The scrubber simply stops at rewindMinIdx, and a control that stops with
  // no explanation reads as missing data rather than a bounded window — the
  // same failure mode as a level that draws nothing. So name the boundary
  // before the user hits it, and point at the tool that does cover the whole
  // session. The bound is the strike-profile history the chart holds, which is
  // a fixed number of buckets ending at the live tip, NOT "since the open".
  const rewindFloorLabel = useMemo(() => {
    const ts = allBars[rewindMinIdx]?.timestamp;
    if (!ts) return null;
    const t = new Date(ts).getTime();
    if (!Number.isFinite(t)) return null;
    return new Date(t).toLocaleString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }, [allBars, rewindMinIdx]);

  // Rewind pins the window's right edge to the bar CONTAINING `rewindTime` (the
  // floor bucket — so the replay clock can sit part-way through the current
  // candle while it builds), clamped into the replayable range; live view pins
  // it to the newest bar (minus pan).
  const rewindEdgeIdx = useMemo(() => {
    if (!rewindActive || rewindTime == null || allBars.length === 0) return null;
    let idx = 0;
    for (let i = 0; i < allBars.length; i++) {
      const t = new Date(allBars[i].timestamp).getTime();
      if (!Number.isFinite(t)) continue;
      if (t <= rewindTime) idx = i;
      else break;
    }
    return clamp(idx, rewindMinIdx, Math.max(0, allBars.length - 1));
  }, [rewindActive, rewindTime, allBars, rewindMinIdx]);

  const viewEnd = rewindEdgeIdx != null ? Math.min(total, rewindEdgeIdx + 1) : total - effOffset;
  const viewStart = Math.max(0, viewEnd - effCount);

  // The right-edge candle rebuilt from sub-interval bars up to the replay clock,
  // so it GROWS during playback instead of snapping in fully formed. Null when
  // not applicable (line/area style, no sub-data, or 1-min) → the full candle is
  // used as-is.
  const partialCurrentBar = useMemo<Bar | null>(() => {
    if (!rewindActive || style !== "candles" || rewindEdgeIdx == null || rewindTime == null || subBars.length === 0) return null;
    const cur = allBars[rewindEdgeIdx];
    if (!cur) return null;
    const startMs = new Date(cur.timestamp).getTime();
    const endMs = startMs + intervalMinutes * 60 * 1000;
    const limit = Math.min(rewindTime, endMs - 1);
    let open: number | null = null;
    let close: number | null = null;
    let high = -Infinity;
    let low = Infinity;
    let up = 0;
    let down = 0;
    for (const s of subBars) {
      if (s.ms < startMs) continue;
      if (s.ms > limit || s.ms >= endMs) break;
      if (open == null) open = s.open;
      close = s.close;
      if (s.high > high) high = s.high;
      if (s.low < low) low = s.low;
      up += s.up;
      down += s.down;
    }
    if (open == null || close == null) return null;
    return {
      timestamp: cur.timestamp,
      open,
      high: Number.isFinite(high) ? high : Math.max(open, close),
      low: Number.isFinite(low) ? low : Math.min(open, close),
      close,
      volume: up + down,
      upVolume: up,
      downVolume: down,
    };
  }, [rewindActive, style, rewindEdgeIdx, rewindTime, subBars, allBars, intervalMinutes]);

  const bars = useMemo(() => {
    const base = allBars.slice(viewStart, viewEnd);
    if (partialCurrentBar && base.length > 0) {
      const copy = base.slice();
      copy[copy.length - 1] = partialCurrentBar;
      return copy;
    }
    return base;
  }, [allBars, viewStart, viewEnd, partialCurrentBar]);

  // The centroid row each visible bar shows (null off-session), and the span
  // of the lines on screen, which joins the price axis like the gamma levels
  // do (same 1.2-bar-span reach), so the lines the reader turned on are drawn
  // rather than clipped.
  const centroidPoints = useMemo(
    () => (centroidsOn ? centroidsForBars(bars, centroidRows, intervalMinutes) : null),
    [centroidsOn, bars, centroidRows, intervalMinutes],
  );
  const centroidSpan = useMemo(() => (centroidPoints ? centroidRange(centroidPoints) : null), [centroidPoints]);

  // ── EMAs ── Computed over every candle in the pool, the live one included,
  // so the newest point follows the tape tick by tick. The pool keeps 400
  // candles, but the feed loads up to 576, and the older ones go in first as
  // warm-up (core/movingAverages), so a 200 has settled long before it reaches
  // the screen. Live only: the delayed snapshot carries 180 candles, too few
  // for the 200, and its Layers switch says so.
  const emaOn = live && overlays.ema;
  const poolStartTs = historicalBars[0]?.timestamp ?? null;
  const emaWarmup = useMemo(() => {
    if (!emaOn || poolStartTs == null) return [];
    const poolStartMs = new Date(poolStartTs).getTime();
    if (!Number.isFinite(poolStartMs)) return [];
    // The rows the pool's own candles were built from are filtered and gridded
    // exactly like this (Stage 1 above), so the warm-up candles are the ones
    // the chart would have drawn had it kept them.
    const rows = shouldOmitClosedMarketTimes(intervalMinutes) ? omitOutOfHoursForSymbol(dataAll, (d) => d.timestamp, symbol) : dataAll;
    const gridOffsetMs = timeframe === "4min" ? candleGridOffsetMs(4, isFuturesSymbol(symbol)) : 0;
    return emaWarmupCloses(
      rows.map((d) => ({ timestamp: d.timestamp, close: Number(d.close ?? d.price) })),
      poolStartMs,
      (ms) => candleStartMs(ms, intervalMinutes, gridOffsetMs),
    );
  }, [emaOn, poolStartTs, dataAll, intervalMinutes, timeframe, symbol]);
  // Each line's value at every pool candle (null until it has `length` candles
  // to start from). A line that is switched off is left out.
  const emaPool = useMemo(() => {
    if (!emaOn || allBars.length === 0) return null;
    const closes = [...emaWarmup, ...allBars.map((b) => b.close)];
    return emaLines.flatMap((line, slot) =>
      line.on ? [{ slot, length: line.length, values: emaSeries(closes, line.length).slice(emaWarmup.length) }] : [],
    );
  }, [emaOn, emaWarmup, allBars, emaLines]);
  // The same values for the candles on screen. While Rewind plays, the edge
  // candle grows from its sub-bars (partialCurrentBar), and so does the edge
  // point, stepped from the line's value one candle earlier.
  const emaVisible = useMemo(() => {
    if (!emaPool) return null;
    return emaPool.map((line) => {
      const values = line.values.slice(viewStart, viewEnd);
      const prev = viewEnd >= 2 ? line.values[viewEnd - 2] : null;
      if (partialCurrentBar && values.length > 0 && prev != null) {
        values[values.length - 1] = emaStep(prev, partialCurrentBar.close, line.length);
      }
      return { ...line, values };
    });
  }, [emaPool, viewStart, viewEnd, partialCurrentBar]);
  // The span of the lines on screen, which joins the price axis the way the
  // centroids do: only within the 1.2-bar-span reach, so a 200 far from price
  // runs off the edge rather than squashing the candles.
  const emaSpan = useMemo(() => (emaVisible ? emaRange(emaVisible.map((l) => l.values)) : null), [emaVisible]);

  // ── Net cumulative volume (the volume pane's second view) ────────────────
  // A running session total of uptick MINUS downtick volume, drawn as an area
  // off a zero line — green while buyers have led the session's tape, red once
  // sellers have taken it back. Same instrument, and the same read, as the
  // Options Flow chart's Directional net volume.
  //
  // It measures ONE session: the total starts at zero on the most recent
  // session's opening bar and every bar before that open reads flat zero, so
  // the pane is "where this session's tape has got to" rather than a hump per
  // day, and the pane's scale belongs to the session on screen instead of being
  // squashed by a busier day beside it.
  //
  // "Most recent" is resolved through the RIGHT EDGE, not the wall clock: the
  // total is accumulated over every bar up to the edge, so a rewound or
  // panned-back view measures the session that edge sits in (the live view's
  // own curve, at the zoom that shows it) instead of blanking out because the
  // live session is off screen. That is also why a cumulative may never be
  // accumulated from the left edge of the viewport: it would print a different
  // number for the same bar at every zoom. The replay's growing edge candle is
  // substituted the same way `bars` substitutes it, so the total fills in with
  // the replay instead of snapping. Daily candles are one bar per session
  // already, so they accumulate across the whole window instead.
  const netVolume = useMemo(() => {
    if (!overlays.volume || volumeMode !== "net" || bars.length === 0) return null;
    const throughEdge = allBars.slice(0, viewEnd);
    if (partialCurrentBar && throughEdge.length > 0) throughEdge[throughEdge.length - 1] = partialCurrentBar;
    const scope = timeframe === "1day" ? "window" : "session";
    const values = cumulativeNetVolume(throughEdge, { scope, symbol }).slice(viewStart, viewEnd);
    if (values.length === 0) return null;
    // Viewport-relative index of the session's first bar — 0 when the open is
    // already off to the left. `bars` ends on the same edge bar `throughEdge`
    // does, so the two agree on which session is the last one.
    const sessionStart = scope === "session" ? lastSessionStartIndex(bars, symbol) : 0;
    return {
      values,
      sessionStart,
      segments: signedAreaSegments(values, [sessionStart]),
      scale: netVolumeScale(values, { top: VOL_TOP, bottom: VOL_BOTTOM }),
      last: values[values.length - 1],
    };
  }, [overlays.volume, volumeMode, bars, allBars, viewStart, viewEnd, partialCurrentBar, timeframe, symbol, VOL_TOP, VOL_BOTTOM]);

  const atLiveEdge = !rewindActive && effOffset === 0;
  const isCustomView = view.offset !== 0 || view.count !== defaultCount || priceIsManual;

  // The gamma structure at the rewound moment: the newest bucket at or before
  // the anchor, within the anchor's own session. Keyed off the CLAMPED anchor,
  // so it tracks the bar actually on the right edge — that's why the walls /
  // flip move as you scrub.
  //
  // This used to take the NEAREST bucket in either direction, which on a
  // five-minute grid and a continuous replay clock meant an anchor at 10:03
  // read 10:05: the levels moved before the tape that moved them. The rule is
  // core/rewindBucket's now, and strictly backward-looking — see its header.
  // `null` when the anchor sits before its session's first bucket, and the
  // levels below draw nothing rather than borrowing a settled session's.
  const rewindBucket = useMemo(
    () => (rewindActive ? resolveRewindBucket(gexBuckets, rewindTime, symbol) : null),
    [rewindActive, rewindTime, gexBuckets, symbol],
  );

  // Session-anchored VWAP for the rewound moment, computed from the pool bars
  // (Σ typical-price × volume ÷ Σ volume over the anchor bar's regular session,
  // up to that bar). The timeseries doesn't carry VWAP, so rather than hide it
  // during rewind we reconstruct it — it reads as the live VWAP would have at
  // that time. Null when there's no volume to weight by.
  const rewindVwap = useMemo(() => {
    if (!rewindActive || rewindEdgeIdx == null) return null;
    const anchor = allBars[rewindEdgeIdx];
    if (!anchor) return null;
    const day = etDayKey(anchor.timestamp);
    let pv = 0;
    let vol = 0;
    for (let i = 0; i <= rewindEdgeIdx; i++) {
      const b = allBars[i];
      if (etDayKey(b.timestamp) !== day || !isWithinRegularMarketHours(b.timestamp)) continue;
      const v = Number(b.volume) || 0;
      if (v <= 0) continue;
      pv += ((b.high + b.low + b.close) / 3) * v;
      vol += v;
    }
    return vol > 0 ? pv / vol : null;
  }, [rewindActive, rewindEdgeIdx, allBars]);

  // The most-recent per-strike bucket that actually carries gamma — the live
  // rail's source. Walk back from the tip so an empty / all-zero after-hours
  // bucket doesn't blank the rail (the last real surface stays drawn).
  // The newest bucket carrying positioning, or the after-close book the API
  // rebuilt without the day's expired contracts (see latestBookBucket) — the
  // same pick the gamma ladders and the delayed public chart make.
  const liveGexBucket = useMemo(() => latestBookBucket(gexBuckets), [gexBuckets]);

  // ── Gamma levels ── Rewind takes flip/walls/pin from the historical bucket,
  // Max Pain from the bucket's per-strike OI and VWAP from the bars;
  // net-GEX-at-spot isn't recoverable from the timeseries, so it's hidden
  // whenever the levels come from a bucket (see netGexAtSpot below). When
  // an expiration filter is active the LIVE flip/walls also come from the
  // filtered timeseries bucket (the endpoint aggregates to the selected
  // expirations), so the level lines track the filtered bars — not the
  // all-expiration summary.
  //
  // The whole-chain branch reads the profile first and the summary second
  // through `firstLevel`, which coerces EACH source before falling through.
  // Written as `coerce(profile ?? summary)` the `??` sits inside the coercion and
  // only fires on a null/undefined profile value, so any other unusable answer
  // consumed the fallback and blanked the level while the summary beside it
  // was serving a perfectly good one (see core/levelValue). That branch is
  // load-bearing here: /api/gex/profile LEFT JOINs gex_summary on an exact
  // timestamp match, so it returns a null flip on any write skew between the
  // two tables and the fallback is taken routinely.
  //
  // `rewindActive` decides the branch rather than `rewindBucket ?? …`: a
  // rewound anchor with no bucket behind it must draw NOTHING, never fall
  // through to the live tip's levels. That fall-through was unreachable while
  // the nearest-match always returned something; strict backward resolution
  // makes it reachable, and a live flip on a rewound bar is exactly the
  // cross-scope contradiction the rest of this block is built to avoid.
  const levelBucket = rewindActive ? rewindBucket : (filteredExp && live ? liveGexBucket : null);
  const flip = levelBucket
    ? levelOrNull(levelBucket.gamma_flip)
    : snapshot ? snapshot.gamma.flip : firstLevel(gexProfile?.gamma_flip, gexSummary?.gamma_flip);
  const callWall = levelBucket
    ? levelOrNull(levelBucket.call_wall)
    : snapshot ? snapshot.gamma.callWall : firstLevel(gexProfile?.call_wall, gexSummary?.call_wall);
  const putWall = levelBucket
    ? levelOrNull(levelBucket.put_wall)
    : snapshot ? snapshot.gamma.putWall : firstLevel(gexProfile?.put_wall, gexSummary?.put_wall);
  // Each wall's strength, only where the rated wall is the strike drawn.
  // Memoized so the walls go into chartWallTier as hook inputs: handed to it
  // bare, React Compiler can't tell they come back unchanged, and stops
  // trusting the layout memo below that depends on them.
  const { callWallTier, putWallTier } = useMemo(() => {
    const liveWallsRow = wallRatingsOn ? liveWalls?.symbols?.find((r) => r.symbol === symbol) ?? null : null;
    return {
      callWallTier: chartWallTier(liveWallsRow, "call", callWall),
      putWallTier: chartWallTier(liveWallsRow, "put", putWall),
    };
  }, [wallRatingsOn, liveWalls, symbol, callWall, putWall]);
  // Max Pain isn't a stored field on the timeseries buckets, but their
  // per-strike open interest is — so during rewind we recover the historical
  // Max Pain from that OI (textbook min-writer-payout strike) instead of
  // dropping it. Live/delayed paths use the served value.
  const maxPain = rewindActive
    ? rewindBucket
      ? computeMaxPainFromStrikes(rewindBucket.strikes)
      : null
    : filteredExp && live && liveGexBucket
      ? computeMaxPainFromStrikes(liveGexBucket.strikes)
      : snapshot ? snapshot.gamma.maxPain : levelOrNull(gexSummary?.max_pain);
  // Sign-consistent at-spot dealer gamma (drives the LONG/SHORT badge). Only
  // the spot-shift profile's net_gex_at_spot is used; we deliberately DON'T
  // fall back to gexSummary.net_gex (the whole-chain total), which can carry
  // the opposite sign and would let the badge contradict the gamma flip. When
  // the point value is absent the badge falls back to the geometric
  // spot-vs-flip read (see longGammaNow), not an opposite-signed total.
  //
  // Withheld whenever `flip` above did NOT come from the live whole-chain
  // spot-shift profile — i.e. while rewinding, and while an expiration filter
  // has the flip coming off `levelBucket`. net_gex_at_spot is always served
  // whole-chain, so pairing it with a subset's (or an earlier moment's) flip
  // reads two different books at once: the badge could say SHORT with price
  // sitting above the flip drawn beside it, and because the bands take their
  // orientation from the badge that inverts the whole regime shading. The
  // Playbook below the chart already applies this rule to the same levels
  // (atSpotGammaForPlaybook); atSpotGammaForScope is the shared statement of
  // it, so the two surfaces can't drift apart again.
  //
  // Under a LIVE filter the selected book's own at-spot figure stands in for
  // the withheld whole-chain one. It needs spot, so it is resolved further down
  // (see netGexAtSpot there); this is only the whole-chain input.
  const wholeChainGexAtSpot = snapshot ? snapshot.gamma.netGexAtSpot : netGexAtSpotOrNull(gexProfile?.net_gex_at_spot);
  // Pin Strike — reachable 0DTE positive-gamma pin, drawn during rewind from
  // the bucket's stored value (the server ships the same per-cycle pin the
  // Daily Replay reads, as of the bucket's close).
  //
  // rewindBucket, NOT levelBucket: levelBucket also fires for a LIVE
  // expiration filter, and the pin must stay unfiltered there — it is
  // 0DTE-by-construction (always same-day, never whole-chain), so it doesn't
  // follow the Expiry selector on any surface (see the note in
  // useGammaPlaybook). Falling back to the summary when there's no bucket
  // keeps it live-sourced alongside flip/walls while the timeseries seeds.
  //
  // Null (no active pin, or a session predating the pin) draws NO LINE —
  // every levelDefs consumer skips a null value. Never a 0 on the axis.
  const pinStrike = rewindActive
    ? rewindBucket ? levelOrNull(rewindBucket.pin_strike) : null
    : levelOrNull(gexSummary?.pin_strike);
  // Confidence rides the SAME source as the pin itself, so the strength shown
  // on the line can never describe a different moment than the line it
  // annotates: the rewound bucket's stored value while rewinding, the live
  // summary otherwise.
  const pinConfidence = rewindActive
    ? rewindBucket ? levelOrNull(rewindBucket.pin_confidence) : null
    : levelOrNull(gexSummary?.pin_confidence);
  // The pin's label ("PIN · STRONG", or "PIN · FAR") needs spot, so it is
  // built beside the level definitions below.
  // GEX King — the whole-chain heaviest-|net-gamma| strike.
  //
  // rewindBucket, NOT levelBucket — exactly like the Pin above: levelBucket
  // also fires for a LIVE expiration filter, and the King must stay
  // whole-chain there, because narrowing it to a subset of expirations would
  // not filter it, it would make it a different metric wearing the same name.
  // While rewinding it comes from the bucket's own stored value, so a replayed
  // moment shows the King as it stood then rather than today's.
  //
  // Still null on the delayed public snapshot, which carries no King at all.
  // Null draws no line — never a 0 on the axis.
  const gexKing = rewindActive
    ? rewindBucket ? levelOrNull(rewindBucket.max_gamma_strike) : null
    : snapshot
      ? null
      : levelOrNull(gexSummary?.max_gamma_strike);
  const vwap = rewindActive ? rewindVwap : snapshot ? snapshot.vwap : levelOrNull(technicals.latest?.vwap_deviation?.vwap);

  const profilePoints = useMemo<ProfilePoint[]>(() => {
    // The rail is a Gaussian-smoothed net-gamma-by-strike density (two lobes at
    // the put-side / call-side walls). Live and rewind draw from the SAME
    // per-strike source (the strike-profile timeseries) so they render
    // identically — only the bucket differs (the rewound moment vs the live
    // tip). Raw per-strike values are discrete and sign-alternating between
    // neighbors, so rewindRailCurve smooths them into the clean silhouette.
    // Same rewind guard the levels above use: while rewinding, the rail is the
    // rewound bucket's or nothing. Falling through to the live tip would draw
    // today's gamma surface beside a rewound candle — and unlike a missing
    // level, a wrong rail is not visibly missing.
    const strikeBucket = rewindActive ? rewindBucket : (live ? liveGexBucket : null);
    if (strikeBucket) return rewindRailCurve(strikeBucket.strikes);
    if (rewindActive) return [];
    // Delayed snapshot: per-strike if present, else the served cumulative curve.
    if (snapshot) return snapshot.strikes ? rewindRailCurve(snapshot.strikes) : snapshot.profile;
    // Fallback while the timeseries seeds: the cumulative GEX-profile curve.
    const raw = gexProfile?.profile;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((p) => ({ price: Number(p.price), gex: Number(p.gex) }))
      .filter((p) => Number.isFinite(p.price) && Number.isFinite(p.gex))
      .sort((a, b) => a.price - b.price);
  }, [gexProfile, snapshot, rewindActive, rewindBucket, liveGexBucket, live]);
  // Which of the two curves above the crosshair readouts are reading. The
  // per-strike density only says how much gamma sits at the strikes near a
  // price; its sign is NOT the regime there (a positive-gamma strike can sit
  // in a net-short book), so the readouts must not label it as one. Only the
  // cumulative GEX-profile fallback is a regime read. Mirrors the branches of
  // profilePoints.
  const profileIsStrikeDensity = rewindActive || (live && liveGexBucket != null) || (snapshot != null && !!snapshot.strikes);

  // ── Price/change readout ─────────────────────────────────────────────────
  // Three readings, TradingView-style (see priceChange.ts):
  //
  //  • headline — the big number + change in the header. The change is always
  //    vs the PREVIOUS cash-session close: live during the cash session; the
  //    frozen 4 PM close + that session's day-change in pre/after-hours and when
  //    closed. When the index→future swap is active it becomes the FUTURE's
  //    price vs the future's own 4 PM print. (Default preferLiveExtendedHours.)
  //
  //  • extRow — the ETF-only second line in pre-market / after-hours: the live
  //    extended-hours price vs the MOST-RECENT cash close (current_session_close).
  //
  //  • tape — the price the chart MARKER + regime sit on. It tracks the live
  //    tape drawn beside it (ETFs draw live extended bars → live quote close);
  //    indexes freeze at the 16:00 cash close, and we show futures headline-only
  //    — so the futures fields are OMITTED here and the marker never jumps to
  //    the future, falling back to current_session_close outside the cash session.
  const quoteClose = snapshot ? snapshot.quote?.close : quote?.close;
  // The session these three readings are computed with. It is `session` except in the
  // first minutes of after-hours, while /api/market/session-closes still answers with
  // the pre-16:00 pair: that payload is the open-session shape and is read as one, so
  // the headline stays on the live tape against the previous close instead of falling
  // back a whole session to yesterday's (see core/sessionCloses.ts). Everything else
  // here — the badge, the LIVE pill, the tip-candle merge — keeps reading `session`.
  const priceSession = resolvePriceSession(session, sessionCloses, quoteTs);
  const headline = getPrimaryPriceChangeSummary({
    quoteClose,
    quoteSession: priceSession,
    sessionCloses,
    displaySource,
    futuresClose: snapshot ? snapshot.quote?.futures_close : quote?.futures_close,
    futuresReferenceClose: snapshot ? snapshot.quote?.futures_reference_close : quote?.futures_reference_close,
  });
  const tape = getPrimaryPriceChangeSummary({
    quoteClose,
    quoteSession: priceSession,
    sessionCloses,
    preferLiveExtendedHours: true,
  });
  const isExtendedHours = priceSession === "pre-market" || priceSession === "after-hours";
  // ETFs/stocks only — indexes have no extended-hours tape (they show futures or
  // "closed" outside the cash session), and the futures swap owns the headline.
  const showExtendedRow = isExtendedHours && !symbolIsIndex && !futuresSwap;
  const extRow = getExtendedHoursRow(quoteClose, sessionCloses?.current_session_close);
  const extIcon = session === "pre-market" ? "sun" : "moon";

  // ── Crosshair state ──────────────────────────────────────────────────────
  // `touch`: the crosshair was put down by a finger. Its readout then pins to
  // the top of the chart instead of trailing the point, which the hand covers.
  const [hover, setHover] = useState<{ idx: number; price: number; px: number; py: number; w: number; h: number; touch?: boolean } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // The chart body is also what full screen measures for its height.
  const setBodyNode = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    setBodyEl(el);
  }, []);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startOffset: number;
    startCenter: number;
    startSpan: number;
    startPriceManual: boolean;
    startZoom: number;
    axisZone: boolean;
    priceEngaged: boolean;
    moved: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  // True while dragging the right-hand price scale (vertical zoom) or hovering
  // over it — drives the ns-resize cursor, TradingView-style.
  const [axisZoomActive, setAxisZoomActive] = useState(false);
  const [overAxis, setOverAxis] = useState(false);

  // Terminal mode: the price the tape is held centered on. The live quote when
  // there is one, else the newest visible bar's close.
  const centerSpot = centerPriceOnSpot ? (liveClose ?? (bars.length ? bars[bars.length - 1].close : null)) : null;

  // ── Domain / scales ──────────────────────────────────────────────────────
  // As a string, so a new array with the same prices does not refit the tape.
  const fitPricesKey = (fitPrices ?? []).join(",");
  const layout = useMemo(() => {
    if (bars.length === 0) return null;
    const lows = bars.map((b) => b.low);
    const highs = bars.map((b) => b.high);
    let dMin = Math.min(...lows);
    let dMax = Math.max(...highs);
    const barSpan = Math.max(dMax - dMin, dMax * 0.001, 0.01);
    // Fold in gamma levels that sit within ~1.2 bar-spans of the tape so the
    // walls/flip stay visible without a far Max Pain blowing out the scale.
    const band = barSpan * 1.2;
    // The PD / PM lines join them only once the reader turns them on, so the
    // default chart's scale is exactly what it was.
    const includable = [
      flip,
      callWall,
      putWall,
      vwap,
      ...(sessionLinesOn ? sessionLevels.map((l) => l.value) : []),
      ...(centroidSpan ? [centroidSpan.min, centroidSpan.max] : []),
      ...(emaSpan ? [emaSpan.min, emaSpan.max] : []),
    ].filter((v): v is number => v != null);
    for (const v of includable) {
      if (v >= dMin - band && v <= dMax + band) {
        dMin = Math.min(dMin, v);
        dMax = Math.max(dMax, v);
      }
    }
    // A surface's own key levels (the radar's Fuse and targets) are in the fit
    // whatever their distance: they are the reason that surface exists.
    for (const v of fitPricesKey ? fitPricesKey.split(",").map(Number) : []) {
      if (!Number.isFinite(v)) continue;
      dMin = Math.min(dMin, v);
      dMax = Math.max(dMax, v);
    }
    const pad = (dMax - dMin) * 0.06 || dMax * 0.01;
    dMin -= pad;
    dMax += pad;
    // Terminal mode: symmetric about spot, wide enough to keep every visible
    // bar, so spot sits at the vertical center of the tape and the ladders
    // beside it (centered on spot by construction) line up with it.
    if (centerSpot != null && Number.isFinite(centerSpot)) {
      const halfSpan = Math.max(centerSpot - dMin, dMax - centerSpot, barSpan * 0.5);
      dMin = centerSpot - halfSpan;
      dMax = centerSpot + halfSpan;
    }

    // Auto-fit domain complete. Apply the manual vertical zoom/pan on top:
    // scrunch by priceView.zoom around a center (priceView.center, or the
    // base window's midpoint until the reader pans vertically).
    const autoMin = dMin;
    const autoMax = dMax;
    // Raw, purely data-derived auto-fit. Reported to the link as-is (see the
    // effect below) — it must never depend on what the link hands back, or the
    // report and the shared window would chase each other.
    const autoMid = (autoMin + autoMax) / 2;
    const autoHalf = Math.max((autoMax - autoMin) / 2, 1e-6);
    // The window the manual zoom/pan is applied to. Four sources, in order:
    // the axis frozen at rewind entry (so scrubbing never moves the y-axis);
    // the window the reader pinned by zooming or panning (so from then on only
    // the reader moves it); the window shared with the other half of a linked
    // board (so two expiries of one symbol start out on identical price bands,
    // and the link holds it once either half is touched); or this chart's own
    // auto-fit.
    const frozen = rewindActive ? frozenAxis : null;
    const held = frozen ?? (priceLink ? null : pinnedAxis);
    const shared = held ? null : linkedBase;
    const baseMid = held ? held.mid : shared ? (shared.min + shared.max) / 2 : autoMid;
    const baseHalf = held
      ? held.half
      : shared
        ? Math.max((shared.max - shared.min) / 2, 1e-6)
        : autoHalf;
    // Linked charts take their zoom/pan from the link, held relative to the
    // base window so it means the same thing on both halves. Unlinked charts
    // keep the private absolute-center view they always had.
    let half: number;
    let center: number;
    if (priceLink) {
      half = baseHalf * (linkedView?.zoom ?? 1);
      center = baseMid + (linkedView?.centerRel ?? 0) * baseHalf;
    } else {
      half = baseHalf * priceView.zoom;
      center = priceView.center ?? baseMid;
    }
    dMin = center - half;
    dMax = center + half;

    const n = bars.length;
    // Asymmetric insets: a small left pad, and a wide right gutter (PAD_RIGHT)
    // so the newest bar sits clear of the axis price tags.
    const xStep = (plotRight - PLOT_LEFT - INNER_PAD_X - PAD_RIGHT) / Math.max(1, n - 1);
    const candleWidth = Math.max(2, Math.min(15, xStep * 0.62));
    const maxVol = Math.max(...bars.map((b) => b.volume), 1);
    const priceAxis = niceAxis(dMin, dMax, 6);

    const xForIndex = (i: number) => PLOT_LEFT + INNER_PAD_X + i * xStep;
    const yPrice = (p: number) => PAD_TOP + (1 - (p - dMin) / (dMax - dMin)) * (PRICE_BOTTOM - PAD_TOP);
    const priceForY = (y: number) => dMin + (1 - (y - PAD_TOP) / (PRICE_BOTTOM - PAD_TOP)) * (dMax - dMin);
    const yVol = (v: number) => VOL_BOTTOM - (v / maxVol) * (VOL_BOTTOM - VOL_TOP);

    return { dMin, dMax, autoMid, autoHalf, baseMid, baseHalf, xStep, candleWidth, maxVol, priceAxis, xForIndex, yPrice, priceForY, yVol, n };
  }, [bars, flip, callWall, putWall, vwap, sessionLinesOn, sessionLevels, centroidSpan, emaSpan, fitPricesKey, priceView.zoom, priceView.center, pinnedAxis, rewindActive, frozenAxis, priceLink, linkedView, linkedBase, centerSpot, plotRight, PLOT_LEFT, INNER_PAD_X, PAD_RIGHT, PAD_TOP, PRICE_BOTTOM, VOL_TOP, VOL_BOTTOM]);

  // A chart that joins a linked rewind before its bars have loaded (added to
  // the board mid-replay, or given a new timeframe) had no window to freeze on
  // entry, so freeze the first one it draws, as entering would have.
  if (rewindActive && frozenAxis == null && layout) {
    setFrozenAxis({ mid: layout.baseMid, half: layout.baseHalf });
  }

  // Terminal mode: report where the tape's price band and the live spot sit, in
  // CSS px from the card's top edge, so the ladders beside the chart can pin
  // their spot row to the same y. Re-measured whenever the layout or the SVG's
  // rendered size changes; only a real move is reported.
  const geometryRef = useRef<ChartGeometry | null>(null);
  // While rewinding the tape's "spot" is the rewound edge bar, so anything
  // pinned to it (the ladders' spot row) follows the replay, not the live print.
  const spotForGeometry = rewindActive
    ? (bars.length ? bars[bars.length - 1].close : null)
    : (liveClose ?? (bars.length ? bars[bars.length - 1].close : null));
  useEffect(() => {
    if (!onGeometry) return;
    const svg = svgRef.current;
    const root = rootRef.current;
    if (!svg || !root || !layout) return;
    const report = () => {
      const sRect = svg.getBoundingClientRect();
      const rRect = root.getBoundingClientRect();
      if (sRect.width <= 0) return;
      const scale = sRect.width / VW;
      const top = sRect.top - rRect.top;
      const next: ChartGeometry = {
        plotTop: top + PAD_TOP * scale,
        plotBottom: top + PRICE_BOTTOM * scale,
        spotY: spotForGeometry != null ? top + layout.yPrice(spotForGeometry) * scale : null,
        height: rRect.height,
      };
      const prev = geometryRef.current;
      const same = (a: number | null, b: number | null) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < 0.5);
      if (prev && same(prev.plotTop, next.plotTop) && same(prev.plotBottom, next.plotBottom) && same(prev.spotY, next.spotY) && same(prev.height, next.height)) return;
      geometryRef.current = next;
      onGeometry(next);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(svg);
    ro.observe(root);
    return () => ro.disconnect();
  }, [onGeometry, layout, spotForGeometry, VW, PAD_TOP, PRICE_BOTTOM]);

  // Broadcast the replay clock so a surface can show the book as of the same
  // moment. Fires on enter, every scrub / playback step, and exit.
  useEffect(() => {
    onRewind?.({ active: rewindActive, time: rewindActive ? rewindTime : null });
  }, [onRewind, rewindActive, rewindTime]);

  // GEX ribbons — the per-strike gamma history behind the tape, from the same
  // 5-min strike-profile buckets the rail and rewind read (live only; the
  // delayed snapshot carries no history). Pure geometry in core/gexRibbons.
  const ribbonLayer = useMemo(() => {
    if (!layout || !live || !overlays.ribbons || gexBuckets.length === 0) return null;
    return buildRibbonLayer(bars, gexBuckets, {
      xForIndex: layout.xForIndex,
      yPrice: layout.yPrice,
      xStep: layout.xStep,
      dMin: layout.dMin,
      dMax: layout.dMax,
    });
  }, [layout, live, overlays.ribbons, gexBuckets, bars]);

  // Centroid lines: the recent (last 15 minutes) pair crisp, the session pair
  // as a wide soft line underneath. Not dashed, so neither reads as a wall.
  const centroidLines = useMemo(() => {
    if (!layout || !centroidPoints) return null;
    const path = (line: "call" | "put" | "callRecent" | "putRecent") => centroidPath(centroidPoints, line, layout.xForIndex, layout.yPrice);
    return { call: path("call"), put: path("put"), callRecent: path("callRecent"), putRecent: path("putRecent") };
  }, [layout, centroidPoints]);
  const emaPaths = useMemo(() => {
    if (!layout || !emaVisible) return null;
    const paths = emaVisible
      .map((line) => ({ slot: line.slot, d: emaPath(line.values, layout.xForIndex, layout.yPrice) }))
      .filter((p) => p.d !== "");
    return paths.length > 0 ? paths : null;
  }, [layout, emaVisible]);

  // Publish this chart's own auto-fit domain so the link can union it with the
  // other half's (see core/linkedPriceAxis). Reports the RAW auto values, which
  // are data-derived and unaffected by whatever window the link hands back — so
  // this settles in one pass instead of oscillating. Withdrawn on unmount, and
  // whenever the chart leaves a linked board.
  const autoMid = layout?.autoMid ?? null;
  const autoHalf = layout?.autoHalf ?? null;
  const linkKey = useId();
  const reportDomain = priceLink?.reportDomain;
  useEffect(() => {
    if (!reportDomain) return;
    if (autoMid == null || autoHalf == null) {
      reportDomain(linkKey, null);
      return;
    }
    reportDomain(linkKey, { symbol, min: autoMid - autoHalf, max: autoMid + autoHalf });
    return () => reportDomain(linkKey, null);
  }, [reportDomain, linkKey, symbol, autoMid, autoHalf]);

  // The reader has taken the price axis over: stop re-fitting it and hold the
  // window on screen now. Every zoom and pan calls this before it moves
  // anything, the time ones included, because a time pan or zoom changes which
  // bars are visible and the auto-fit would re-scale the price axis under the
  // reader's hand. Only the first call pins; after that it does nothing. On a
  // linked board the link holds the shared window for both halves instead.
  const holdPriceAxis = () => {
    if (priceLink) {
      priceLink.hold();
      return;
    }
    if (!layout) return;
    const { baseMid, baseHalf } = layout;
    setPinnedAxis((pa) => pa ?? { mid: baseMid, half: baseHalf });
  };

  // Every price zoom / pan goes through one of these two. On a linked board
  // they write the shared view — a zoom multiplier plus a pan relative to the
  // shared base window — so both halves move together; otherwise they update
  // this chart's own axis. Either way the first one holds the base window, so
  // the zoom or pan is never re-scaled by the auto-fit afterward. They are
  // split by axis so that zooming never disturbs the pan and vice versa, in
  // either mode.
  const commitPriceZoom = (nextZoom: number) => {
    if (priceLink) {
      priceLink.setView({ zoom: nextZoom, centerRel: linkedView?.centerRel ?? 0 });
      return;
    }
    holdPriceAxis();
    setPriceView((pv) => (pv.zoom === nextZoom ? pv : { zoom: nextZoom, center: pv.center }));
  };

  const commitPriceCenter = (nextCenter: number) => {
    if (priceLink) {
      if (!layout) return;
      priceLink.setView({
        zoom: linkedView?.zoom ?? 1,
        centerRel: layout.baseHalf ? (nextCenter - layout.baseMid) / layout.baseHalf : 0,
      });
      return;
    }
    holdPriceAxis();
    setPriceView((pv) => (pv.center === nextCenter ? pv : { zoom: pv.zoom, center: nextCenter }));
  };

  // The price range the rail covers. Inline it is exactly the tape's visible
  // domain — the rail is a column of the chart and shows what the chart shows.
  // Panelled it is the panel's own extent, which reaches past the tape at both
  // ends, so the strikes just off-screen are drawn instead of cropped.
  const railDomain = useMemo(() => {
    if (!layout) return null;
    if (!inPanel) return { min: layout.dMin, max: layout.dMax };
    return { max: layout.priceForY(panelVb.y), min: layout.priceForY(panelVb.y + panelVb.h) };
  }, [layout, inPanel, panelVb.y, panelVb.h]);

  // Panelled, a slim strike axis runs down the panel's left edge (see
  // strikeAxis below) and the rail starts past it. Its width is sized for the
  // widest strike on the panel, so it holds still as the reader zooms and only
  // changes when the symbol's price runs to another digit.
  const strikeAxisW = inPanel && railDomain ? strikeAxisWidth(railDomain.max) : 0;
  const railLeft = inPanel ? strikeAxisW : RAIL_LEFT;
  const railRight = inPanel ? panelVb.w : RAIL_RIGHT;
  const railCenter = (railLeft + railRight) / 2;
  const railHalf = (railRight - railLeft) / 2 - 10;

  // Rail silhouette geometry (net dealer gamma by price, aligned to the y-axis).
  const rail = useMemo(() => {
    if (!layout || !railDomain || profilePoints.length < 2) return null;
    const pts = profilePoints.filter((p) => p.price >= railDomain.min && p.price <= railDomain.max);
    if (pts.length < 2) return null;
    const maxAbs = Math.max(...pts.map((p) => Math.abs(p.gex)), 1);
    const xFor = (gex: number) => railCenter + clamp(gex / maxAbs, -1, 1) * railHalf;
    const yFor = (price: number) => layout.yPrice(price);

    const posPath =
      `M ${railCenter} ${yFor(pts[0].price)} ` +
      pts.map((p) => `L ${xFor(Math.max(0, p.gex)).toFixed(1)} ${yFor(p.price).toFixed(1)}`).join(" ") +
      ` L ${railCenter} ${yFor(pts[pts.length - 1].price)} Z`;
    const negPath =
      `M ${railCenter} ${yFor(pts[0].price)} ` +
      pts.map((p) => `L ${xFor(Math.min(0, p.gex)).toFixed(1)} ${yFor(p.price).toFixed(1)}`).join(" ") +
      ` L ${railCenter} ${yFor(pts[pts.length - 1].price)} Z`;
    const edge = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(p.gex).toFixed(1)} ${yFor(p.price).toFixed(1)}`).join(" ");

    // Peaks — the call-side and put-side extrema (the literal "walls").
    let callPeak = pts[0];
    let putPeak = pts[0];
    for (const p of pts) {
      if (p.gex > callPeak.gex) callPeak = p;
      if (p.gex < putPeak.gex) putPeak = p;
    }
    return { pts, maxAbs, xFor, yFor, posPath, negPath, edge, callPeak, putPeak };
  }, [layout, railDomain, profilePoints, railCenter, railHalf]);

  // Interpolate net dealer gamma at an arbitrary price (for the crosshair).
  const gexAtPrice = useCallback(
    (price: number): number | null => {
      const pts = profilePoints;
      if (pts.length === 0) return null;
      if (price <= pts[0].price) return pts[0].gex;
      if (price >= pts[pts.length - 1].price) return pts[pts.length - 1].gex;
      for (let i = 1; i < pts.length; i++) {
        if (price <= pts[i].price) {
          const a = pts[i - 1];
          const b = pts[i];
          const t = (price - a.price) / Math.max(1e-9, b.price - a.price);
          return a.gex + t * (b.gex - a.gex);
        }
      }
      return pts[pts.length - 1].gex;
    },
    [profilePoints],
  );

  // ── Per-strike gamma bars (net / split / combined) ── the discrete
  // gamma-by-strike profile drawn inline in the rail column when the rail is
  // switched off its smoothed silhouette. call_gamma/put_gamma/net_gamma are the
  // signed dollar-gamma quantities the timeseries carries (call ≥ 0, put ≤ 0,
  // net = call + put). Live/rewind only; the delayed snapshot ships net but no
  // per-strike call/put split, so effectiveRailMode is pinned to silhouette there.
  const railStrikes = useMemo<RailStrike[]>(() => {
    const bucket = rewindActive ? rewindBucket : (live ? liveGexBucket : null);
    const src = bucket?.strikes ?? null;
    if (!Array.isArray(src)) return [];
    return src
      .map((s) => ({
        price: levelOrNull(s.strike) ?? NaN,
        callGex: levelOrNull(s.call_gamma) ?? 0,
        putGex: levelOrNull(s.put_gamma) ?? 0,
        netGex: levelOrNull(s.net_gamma) ?? 0,
        callOi: levelOrNull(s.call_oi),
        putOi: levelOrNull(s.put_oi),
      }))
      .filter((s) => Number.isFinite(s.price))
      .sort((a, b) => a.price - b.price);
  }, [rewindActive, rewindBucket, liveGexBucket, live]);

  // The rows the strike panel's hover card reads. Live and in rewind they are
  // the rail's own rows, from the bucket its bars are drawn from. The delayed
  // snapshot's surface (what its silhouette is smoothed from) ships net gamma
  // and open interest but no call/put split, so there the two sides are null
  // and the card leaves them out rather than printing a zero.
  const panelRows = useMemo<PanelStrikeRow[]>(() => {
    if (!snapshot) return railStrikes;
    return (snapshot.strikes ?? [])
      .map((s) => ({
        price: levelOrNull(s.strike) ?? NaN,
        callGex: null,
        putGex: null,
        netGex: levelOrNull(s.net_gamma) ?? 0,
        callOi: levelOrNull(s.call_oi),
        putOi: levelOrNull(s.put_oi),
      }))
      .filter((s) => Number.isFinite(s.price))
      .sort((a, b) => a.price - b.price);
  }, [snapshot, railStrikes]);

  // ── Per-expiration gradient for the rail bars ──
  // The strike-profile timeseries sums gamma server-side across the selected
  // expirations, so its buckets carry no per-expiration dimension. The
  // /api/gex/by-strike snapshot IS broken out per expiration, so it supplies
  // the *split* that subdivides each authoritative call/put bar into DTE-ranked
  // segments — nearest expiration anchored at the zero baseline (boldest),
  // fanning out to the furthest at the bar's tip (faintest). Exactly the ramp
  // the GEX Strike Profile chart draws.
  //
  // Only fetched when it can actually be drawn: live, rail on, and in one of
  // the call/put bar modes (Net is a single signed bar — a per-expiration net
  // can flip sign, so it has no meaningful stack, same as the Strike Profile).
  //
  // The snapshot is "now", so while rewinding the split comes from the replay
  // frame at the rewound bucket's time instead: the same per-(strike,
  // expiration) rows, as they stood then (useReplayFrameRows). The bars stay
  // the bucket's own, so the gradient replays with them the way it does on
  // the Daily Replay.
  const railStackEnabled =
    live && railOn && (effectiveRailMode === "split" || effectiveRailMode === "combined");
  const liveStackEnabled = railStackEnabled && !rewindActive;
  // limit / sort match the GEX Strike Profile's call so the two pages hit the
  // identical URL (and therefore the same server-side read cache).
  const { data: gexByStrikeRows } = useGEXByStrike(symbol, 200, liveStackEnabled ? 10000 : 0, "impact", liveStackEnabled);
  const rewindStackTs = railStackEnabled && rewindActive && rewindBucket ? isoOrNull(rewindBucket.timestamp) : null;
  const rewindFrame = useReplayFrameRows(symbol, rewindStackTs);

  const todayKey = etTodayDateKey();
  // Placed here rather than beside availableExpiries above: it needs todayKey,
  // and both sit at the component's top level so the hook order is stable.
  const railZeroDte = useZeroDteOption(availableExpiries, todayKey);

  // The day the split counts DTE from: today live, the rewound bucket's own day
  // while rewinding, so that day's 0DTE is still on the ramp (and labeled
  // 0DTE) rather than dropped as expired.
  const railSplitDayKey = rewindActive && rewindBucket ? etDateKeyFor(rewindBucket.timestamp) || todayKey : todayKey;
  // While the rewound moment's frame loads, the last one read stands in, but
  // never one from another session: that would grade the bars with a chain
  // that had not listed, or had already settled, those expirations.
  const railSplitRows = rewindActive
    ? rewindFrame && rewindBucket &&
      tradingSessionKeyFor(rewindFrame.ts, symbol) === tradingSessionKeyFor(rewindBucket.timestamp, symbol)
      ? rewindFrame.rows
      : null
    : gexByStrikeRows;

  // strike(cents) → normalized expiration → call/put magnitudes, plus the
  // snapshot's expiration universe (nearest-first = DTE rank).
  const { perStrike: railPerStrikeExp, expirations: railByStrikeExps } = useMemo(
    () => buildExpirationSplit(railSplitRows, railSplitDayKey),
    [railSplitRows, railSplitDayKey],
  );

  // DTE-ranked opacity keyed on the FULL snapshot universe so a segment's shade
  // stays stable regardless of which expirations are filtered in.
  const railExpOpacity = useMemo(() => expirationOpacityRamp(railByStrikeExps), [railByStrikeExps]);

  // The shown subset (nearest-first). Empty selection = All → whole universe.
  const railStackExpiries = useMemo(
    () => shownExpirations(railByStrikeExps, effectiveRailExpiries),
    [railByStrikeExps, effectiveRailExpiries],
  );

  // Per-strike, per-side expiration SHARES (nearest→furthest DTE) among the
  // shown expirations. These subdivide the authoritative timeseries bar width —
  // the by-strike snapshot only supplies the *split*, never the magnitude, so a
  // truncated/near-spot snapshot can't distort the levels: the segments always
  // sum back to the real aggregate bar. A side with no by-strike data at a
  // strike yields an empty list → that side renders as a single solid bar.
  const railStackedByStrike = useMemo(() => {
    const m = new Map<number, { call: ExpirationSegment[]; put: ExpirationSegment[] }>();
    railPerStrikeExp.forEach((inner, key) => {
      m.set(key, {
        call: expirationShares(inner, railStackExpiries, (c) => c.call),
        put: expirationShares(inner, railStackExpiries, (c) => c.put),
      });
    });
    return m;
  }, [railPerStrikeExp, railStackExpiries]);

  const railStackingActive = railStackEnabled && railStackedByStrike.size > 0;

  // Draws one call/put bar as its expiration stack: `totalWidth` is the
  // authoritative aggregate width and `segs` the by-strike shares partitioning
  // it, so the segments always sum back to the real bar. dir = +1 grows right
  // (calls), -1 left (puts); the nearest DTE sits at the zero baseline
  // (boldest), the furthest at the tip. Returns null when there's no
  // per-expiration split (caller draws the plain aggregate bar instead).
  const railStackSegments = (
    keyPrefix: string,
    segs: ExpirationSegment[],
    dir: 1 | -1,
    totalWidth: number,
    y: number,
    barH: number,
    fill: string,
  ): ReactNode[] | null => {
    if (segs.length === 0 || !(totalWidth > 0)) return null;
    // With a single expiration shown the DTE ramp carries no information, so
    // render it at full strength rather than its (dimmer) absolute-DTE shade.
    const singleShown = railStackExpiries.length <= 1;
    const rects: ReactNode[] = [];
    const yTop = y - barH / 2;
    let cursor = railCenter;
    segs.forEach(({ exp, frac }) => {
      const w = totalWidth * frac;
      if (!(w > 0)) return;
      rects.push(
        <rect
          key={`${keyPrefix}-${exp}`}
          x={dir > 0 ? cursor : cursor - w}
          y={yTop}
          width={w}
          height={barH}
          fill={fill}
          opacity={(singleShown ? 1 : railExpOpacity.get(exp) ?? 1) * RAIL_BAR_OPACITY}
        />,
      );
      cursor += dir * w;
    });
    return rects.length ? rects : null;
  };

  // Bar geometry: an x-scale max per mode, a bar thickness from the median
  // vertical strike spacing, and a density gate for the on-bar $ labels.
  const railBars = useMemo(() => {
    if (!layout || !railDomain || effectiveRailMode === "silhouette") return null;
    const inView = railStrikes.filter((s) => s.price >= railDomain.min && s.price <= railDomain.max);
    if (inView.length === 0) return null;
    const maxAbs =
      effectiveRailMode === "net"
        ? Math.max(...inView.map((s) => Math.abs(s.netGex)), 1)
        : effectiveRailMode === "split"
          ? Math.max(...inView.flatMap((s) => [Math.abs(s.callGex), Math.abs(s.putGex)]), 1)
          : Math.max(...inView.flatMap((s) => [Math.abs(s.callGex), Math.abs(s.putGex), Math.abs(s.netGex)]), 1);
    const wFor = (v: number) => (Math.abs(v) / maxAbs) * railHalf;
    const ys = inView.map((s) => layout.yPrice(s.price)).sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 1; i < ys.length; i++) gaps.push(ys[i] - ys[i - 1]);
    gaps.sort((a, b) => a - b);
    const slot = gaps.length ? gaps[Math.floor(gaps.length / 2)] : PRICE_BOTTOM - PAD_TOP;
    const barH = Math.max(1.5, Math.min(11, slot * 0.6));
    const showLabels = railLabels && slot >= RAIL_LABEL_MIN_SLOT;
    return { inView, maxAbs, wFor, barH, showLabels };
  }, [layout, railDomain, railStrikes, effectiveRailMode, railLabels, railHalf, PAD_TOP, PRICE_BOTTOM]);

  // Day-boundary separators for the time axis.
  const dateMarkers = useMemo(() => {
    const markers: Array<{ index: number; label: string }> = [];
    let prevKey = "";
    bars.forEach((bar, index) => {
      const dt = new Date(bar.timestamp);
      const key = dt.toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
      if (key === prevKey) return;
      prevKey = key;
      markers.push({ index, label: dt.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) });
    });
    return markers;
  }, [bars]);

  // Contiguous runs of visible bars that share an ET trading date, so a single
  // date label can be centered under each day's span (the row below the times).
  const dateGroups = useMemo(() => {
    const groups: Array<{ startIdx: number; endIdx: number; label: string }> = [];
    const keyFmt = (ts: string) => new Date(ts).toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
    const labelFmt = (ts: string) => new Date(ts).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
    let curKey = "";
    let start = 0;
    bars.forEach((b, i) => {
      const key = keyFmt(b.timestamp);
      if (i === 0) {
        curKey = key;
        start = 0;
      } else if (key !== curKey) {
        groups.push({ startIdx: start, endIdx: i - 1, label: labelFmt(bars[start].timestamp) });
        curKey = key;
        start = i;
      }
    });
    if (bars.length > 0) groups.push({ startIdx: start, endIdx: bars.length - 1, label: labelFmt(bars[start].timestamp) });
    return groups;
  }, [bars]);

  // Mobile browsers replay a tap as mousedown/mousemove/mouseup a moment
  // later. The touch handlers below already acted on it, so the mouse path
  // sits out for a beat after any touch rather than acting on it twice.
  const lastTouchAtRef = useRef(0);
  const fromRecentTouch = () => Date.now() - lastTouchAtRef.current < 800;

  const handlePointerDown = (e: MouseEvent<SVGSVGElement>) => {
    if (fromRecentTouch()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = (e.clientX - rect.left) * (VW / Math.max(1, rect.width));
    // A drag that starts on the right-hand price scale zooms the y-axis
    // (TradingView-style) rather than panning.
    const axisZone = vx > plotRight && vx < axisRight;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startOffset: effOffset,
      startCenter: layout ? (layout.dMin + layout.dMax) / 2 : 0,
      startSpan: layout ? layout.dMax - layout.dMin : 1,
      startPriceManual: priceIsManual,
      startZoom: effPriceZoom,
      axisZone,
      priceEngaged: false,
      moved: false,
    };
    if (axisZone) setAxisZoomActive(true);
  };

  const handlePointerMove = (e: MouseEvent<SVGSVGElement>) => {
    if (!layout || bars.length === 0 || fromRecentTouch()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const drag = dragRef.current;
    if (drag) {
      const dxScreen = e.clientX - drag.startX;
      const dyScreen = e.clientY - drag.startY;
      // Price-scale drag → vertical zoom about the current center. Drag up
      // zooms in (candles stretch), drag down zooms out (compress).
      if (drag.axisZone) {
        if (!drag.moved && Math.abs(dyScreen) > 2) {
          drag.moved = true;
          setDragging(true);
          setHover(null);
        }
        if (drag.moved) {
          const factor = Math.exp(dyScreen * 0.006);
          commitPriceZoom(clamp(drag.startZoom * factor, PRICE_ZOOM_MIN, PRICE_ZOOM_MAX));
        }
        return;
      }
      if (!drag.moved && Math.hypot(dxScreen, dyScreen) > 3) {
        drag.moved = true;
        setDragging(true);
        setHover(null);
        holdPriceAxis();
      }
      if (drag.moved) {
        // Horizontal → time pan. Dragging the tape right reveals older bars.
        const dxView = dxScreen * (VW / Math.max(1, rect.width));
        const dBars = Math.round(dxView / Math.max(1e-9, layout.xStep));
        const nextOffset = clamp(drag.startOffset + dBars, 0, maxOffset);
        setView((v) => (v.offset === nextOffset ? v : { ...v, offset: nextOffset }));

        // Vertical → price pan. Once the axis was already held when the drag
        // began, a drag pans both ways, as on any chart whose scale is set by
        // hand. On a chart still fitting itself, only a gesture that turns
        // clearly vertical pans price, so a sideways drag doesn't wobble it.
        const verticalGesture = Math.abs(dyScreen) > Math.abs(dxScreen) && Math.abs(dyScreen) > 6;
        if (drag.startPriceManual || drag.priceEngaged || verticalGesture) {
          drag.priceEngaged = true;
          const dyView = dyScreen * (VH / Math.max(1, rect.height));
          const dPrice = (dyView * drag.startSpan) / (PRICE_BOTTOM - PAD_TOP);
          // Within reach of the bars on screen, but never a snap: a held axis
          // can sit well away from the bars a pan through time brought into
          // view, and the drag carries on from wherever the window is.
          const lo = Math.min(drag.startCenter, layout.autoMid - layout.autoHalf * 6);
          const hi = Math.max(drag.startCenter, layout.autoMid + layout.autoHalf * 6);
          commitPriceCenter(clamp(drag.startCenter + dPrice, lo, hi));
        }
        return;
      }
    }
    const vx = (e.clientX - rect.left) * (VW / Math.max(1, rect.width));
    const vy = (e.clientY - rect.top) * (VH / Math.max(1, rect.height));
    // Over the price scale (not dragging): show the ns-resize affordance and
    // suppress the crosshair, so the drag-to-zoom target reads clearly.
    const inAxis = vx > plotRight && vx < axisRight;
    if (inAxis) {
      if (!overAxis) setOverAxis(true);
      setHover(null);
      return;
    }
    if (overAxis) setOverAxis(false);
    const idx = Math.round((vx - PLOT_LEFT - INNER_PAD_X) / Math.max(1e-9, layout.xStep));
    const clampedIdx = Math.max(0, Math.min(bars.length - 1, idx));
    const price = layout.priceForY(clamp(vy, PAD_TOP, PRICE_BOTTOM));
    setHover({ idx: clampedIdx, price, px: e.clientX - rect.left, py: e.clientY - rect.top, w: rect.width, h: rect.height });
  };

  const endDrag = () => {
    dragRef.current = null;
    if (dragging) setDragging(false);
    if (axisZoomActive) setAxisZoomActive(false);
  };

  const handlePointerLeave = () => {
    // A touch crosshair is meant to stay put after the finger lifts; the
    // replayed mouseleave from the tap must not take it straight back down.
    if (fromRecentTouch()) return;
    setHover(null);
    if (overAxis) setOverAxis(false);
    endDrag();
  };

  // ── Touch ────────────────────────────────────────────────────────────────
  // A finger gets its own grammar, because a touchscreen has no hover and no
  // wheel. The SVG claims only horizontal gestures (touch-action: pan-y), so a
  // vertical swipe still scrolls the page, while:
  //   • a horizontal drag pans through time,
  //   • two fingers pinch the time axis in and out about their midpoint,
  //   • a press-and-hold drops the crosshair, and the held finger scrubs it,
  //   • a tap drops the crosshair where it lands, and a tap on a chart already
  //     showing one lifts it.
  // The crosshair outlives the finger so its readout can actually be read.
  // Mouse and pen input never reach these handlers.
  const touchRef = useRef<{
    points: Map<number, { x: number; y: number }>;
    mode: "pending" | "pan" | "scrub" | "pinch" | "spent";
    startX: number;
    startY: number;
    startOffset: number;
    pinchDist: number;
    pinchCount: number;
    pinchOffset: number;
    pinchAnchorVx: number;
    holdTimer: ReturnType<typeof setTimeout> | null;
    hadHover: boolean;
  } | null>(null);

  const hoverAtClient = (clientX: number, clientY: number, rect: DOMRect, touch: boolean) => {
    if (!layout || bars.length === 0) return;
    const vx = (clientX - rect.left) * (VW / Math.max(1, rect.width));
    const vy = (clientY - rect.top) * (VH / Math.max(1, rect.height));
    const idx = Math.round((vx - PLOT_LEFT - INNER_PAD_X) / Math.max(1e-9, layout.xStep));
    const clampedIdx = Math.max(0, Math.min(bars.length - 1, idx));
    const price = layout.priceForY(clamp(vy, PAD_TOP, PRICE_BOTTOM));
    setHover({ idx: clampedIdx, price, px: clientX - rect.left, py: clientY - rect.top, w: rect.width, h: rect.height, touch });
  };

  // Time zoom by `factor` about a viewBox x, from a captured starting view —
  // the pinch's anchor stays under the fingers for the whole gesture instead
  // of drifting as each frame compounds on the last.
  const zoomTimeFrom = (anchorVx: number, startCount: number, startOffset: number, factor: number) => {
    if (total <= 1) return;
    const curCount = clamp(startCount, MIN_COUNT, Math.max(MIN_COUNT, total));
    const curOffset = clamp(startOffset, 0, Math.max(0, total - curCount));
    const curEnd = total - curOffset;
    const curStart = Math.max(0, curEnd - curCount);
    const curVisible = Math.max(1, curEnd - curStart);
    const curXStep = (plotRight - PLOT_LEFT - INNER_PAD_X - PAD_RIGHT) / Math.max(1, curVisible - 1);
    const rel = clamp((anchorVx - PLOT_LEFT - INNER_PAD_X) / Math.max(1e-9, curXStep), 0, curVisible - 1);
    const anchorAbs = curStart + rel;
    const f = curVisible > 1 ? rel / (curVisible - 1) : 0.5;
    const newCount = clamp(Math.round(curCount * factor), MIN_COUNT, total);
    const newStart = Math.round(anchorAbs - f * (newCount - 1));
    const newOffset = clamp(total - (newStart + newCount), 0, Math.max(0, total - newCount));
    setView((v) => (v.count === newCount && v.offset === newOffset ? v : { count: newCount, offset: newOffset }));
  };

  const clearHold = () => {
    const t = touchRef.current;
    if (t?.holdTimer) {
      clearTimeout(t.holdTimer);
      t.holdTimer = null;
    }
  };

  const handleTouchDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== "touch" || !layout) return;
    lastTouchAtRef.current = Date.now();
    const svg = e.currentTarget;
    let t = touchRef.current;
    if (!t) {
      t = {
        points: new Map(),
        mode: "pending",
        startX: e.clientX,
        startY: e.clientY,
        startOffset: effOffset,
        pinchDist: 0,
        pinchCount: effCount,
        pinchOffset: effOffset,
        pinchAnchorVx: 0,
        holdTimer: null,
        hadHover: hover != null,
      };
      touchRef.current = t;
    }
    t.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    if (t.points.size === 1) {
      // Held still long enough, it is a crosshair rather than a pan.
      const x = e.clientX;
      const y = e.clientY;
      t.holdTimer = setTimeout(() => {
        const cur = touchRef.current;
        if (!cur || cur.mode !== "pending") return;
        cur.mode = "scrub";
        cur.holdTimer = null;
        hoverAtClient(x, y, svg.getBoundingClientRect(), true);
      }, 260);
    } else if (t.points.size === 2) {
      clearHold();
      const [a, b] = [...t.points.values()];
      const rect = svg.getBoundingClientRect();
      t.mode = "pinch";
      t.pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      t.pinchCount = effCount;
      t.pinchOffset = effOffset;
      t.pinchAnchorVx = ((a.x + b.x) / 2 - rect.left) * (VW / Math.max(1, rect.width));
      setHover(null);
      holdPriceAxis();
    }
  };

  const handleTouchMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const t = touchRef.current;
    if (e.pointerType !== "touch" || !t || !t.points.has(e.pointerId) || !layout) return;
    lastTouchAtRef.current = Date.now();
    t.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = e.currentTarget.getBoundingClientRect();
    if (t.mode === "pinch") {
      if (t.points.size < 2) return;
      const [a, b] = [...t.points.values()];
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      // Fingers apart → fewer bars (zoom in); together → more.
      zoomTimeFrom(t.pinchAnchorVx, t.pinchCount, t.pinchOffset, t.pinchDist / dist);
      return;
    }
    if (t.mode === "scrub") {
      hoverAtClient(e.clientX, e.clientY, rect, true);
      return;
    }
    const dx = e.clientX - t.startX;
    if (t.mode === "pending") {
      if (Math.abs(dx) < 8) return;
      clearHold();
      t.mode = "pan";
      t.startX = e.clientX;
      t.startOffset = effOffset;
      setHover(null);
      holdPriceAxis();
      return;
    }
    if (t.mode === "pan") {
      // Dragging the tape right reveals older bars, as with the mouse.
      const dxView = (e.clientX - t.startX) * (VW / Math.max(1, rect.width));
      const dBars = Math.round(dxView / Math.max(1e-9, layout.xStep));
      const nextOffset = clamp(t.startOffset + dBars, 0, maxOffset);
      setView((v) => (v.offset === nextOffset ? v : { ...v, offset: nextOffset }));
    }
  };

  const handleTouchEnd = (e: ReactPointerEvent<SVGSVGElement>) => {
    const t = touchRef.current;
    if (e.pointerType !== "touch" || !t) return;
    lastTouchAtRef.current = Date.now();
    const wasTap = e.type === "pointerup" && t.mode === "pending" && t.points.size === 1;
    t.points.delete(e.pointerId);
    clearHold();
    if (wasTap) {
      if (t.hadHover) setHover(null);
      else hoverAtClient(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), true);
    }
    if (t.points.size === 0) {
      touchRef.current = null;
    } else if (t.mode === "pinch") {
      // One finger left after a pinch: ignore it until it lifts, rather than
      // letting it turn into a pan that jumps from wherever it now sits.
      t.mode = "spent";
    }
  };

  // Back to the live view, and the price axis back to fitting itself.
  const resetView = () => {
    setView({ count: defaultCount, offset: 0 });
    setPriceView(DEFAULT_PRICE_VIEW);
    setPinnedAxis(null);
    priceLink?.setView(null);
    setHover(null);
  };

  // For a jump back to the live edge. A price axis the reader holds keeps their
  // scale, but if the latest price has left its window the window is
  // re-centered on it, so the jump always lands on the bar it names. An axis
  // still fitting itself finds the live bars on its own.
  const keepLatestInHeldWindow = () => {
    if (!priceIsManual || !layout) return;
    const latest = liveClose ?? allBars[allBars.length - 1]?.close ?? null;
    if (latest == null || !Number.isFinite(latest)) return;
    if (latest < layout.dMin || latest > layout.dMax) commitPriceCenter(latest);
  };

  // ── PNG export ──────────────────────────────────────────────────────────
  // Snapshot the instrument exactly as it stands — same overlays, same zoom,
  // same expiry filter — the way TradingView's camera does. The raster comes
  // off the SVG's viewBox, so the file is the board as drawn for this card, at
  // 2x: the card's own width, at any width (see desktopCanvas).
  const [exportState, setExportState] = useState<"idle" | "working" | "error">("idle");

  const downloadPng = async () => {
    const svg = svgRef.current;
    if (!svg) return;
    setExportState("working");
    try {
      // Drop the crosshair before serializing: a hover readout frozen into a
      // saved image is a value from whenever the mouse happened to be there.
      // Moving to this button usually clears it via the SVG's pointer-leave,
      // but a touch tap or a keyboard activation never fires that — and the
      // clear has to be COMMITTED before we read the DOM, so wait a frame
      // rather than serializing the tree React has not re-rendered yet.
      if (hover) {
        setHover(null);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      const blob = await chartSvgToPngBlob(svg, {
        background: resolvedBackground(containerRef.current),
      });
      const stamp = etTodayDateKey();
      downloadBlob(blob, `zerogex-${symbol.toLowerCase()}-${timeframe}-${stamp}.png`);
      setExportState("idle");
    } catch (err) {
      console.error("Failed to export chart PNG", err);
      setExportState("error");
      setTimeout(() => setExportState("idle"), 2500);
    }
  };

  // Time zoom about the current view center (used by the on-screen buttons).
  const zoomTimeCentered = (factor: number) => {
    setHover(null);
    holdPriceAxis();
    setView((v) => {
      if (total <= 1) return v;
      const curCount = clamp(v.count, MIN_COUNT, Math.max(MIN_COUNT, total));
      const curOffset = clamp(v.offset, 0, Math.max(0, total - curCount));
      const center = total - curOffset - curCount / 2;
      const newCount = clamp(Math.round(curCount * factor), MIN_COUNT, total);
      const newStart = Math.round(center - newCount / 2);
      const newOffset = clamp(total - (newStart + newCount), 0, Math.max(0, total - newCount));
      return { count: newCount, offset: newOffset };
    });
  };

  // Vertical (price) zoom — scrunch/expand about the current center.
  const zoomPrice = (factor: number) => {
    commitPriceZoom(clamp(effPriceZoom * factor, PRICE_ZOOM_MIN, PRICE_ZOOM_MAX));
  };

  // The wheel listener below is attached natively and re-attached only when the
  // TIME view changes, so anything it calls must be reached through a ref —
  // closing over zoomPrice directly would freeze the price zoom at whatever it
  // was when the listener was last attached, and every wheel tick would scale
  // that same stale value instead of compounding. holdPriceAxis likewise, or it
  // would pin the price window from whenever that was.
  const zoomPriceRef = useRef(zoomPrice);
  const holdPriceAxisRef = useRef(holdPriceAxis);
  useEffect(() => {
    zoomPriceRef.current = zoomPrice;
    holdPriceAxisRef.current = holdPriceAxis;
  });

  // Wheel. A bare wheel is left alone so the page scrolls — see core/wheelZoom
  // for why. Ctrl/Cmd (or trackpad pinch) → time zoom, anchored on the bar
  // under the cursor; Shift, or the cursor over the price axis / rail →
  // vertical price zoom. Attached natively with { passive: false } so that
  // preventDefault actually stops the page on the gestures we DO claim
  // (React's synthetic onWheel can be passive).
  useEffect(() => {
    const el = svgRef.current;
    if (!el || total <= 1) return;
    const onWheel = (e: WheelEvent) => {
      // A horizontal trackpad swipe carries no deltaY; zooming on it would
      // pick a direction out of thin air.
      if (e.deltaY === 0) return;
      const rect = el.getBoundingClientRect();
      const vx = (e.clientX - rect.left) * (VW / Math.max(1, rect.width));
      const action = wheelAction({
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        overPriceAxis: vx > plotRight,
      });
      if (action === "page-scroll") return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1 / ZOOM_FACTOR : ZOOM_FACTOR;
      if (action === "zoom-price") {
        zoomPriceRef.current(factor);
        return;
      }
      setHover(null);
      holdPriceAxisRef.current();
      const curCount = clamp(view.count, MIN_COUNT, Math.max(MIN_COUNT, total));
      const curOffset = clamp(view.offset, 0, Math.max(0, total - curCount));
      const curEnd = total - curOffset;
      const curStart = Math.max(0, curEnd - curCount);
      const curVisible = Math.max(1, curEnd - curStart);
      const curXStep = (plotRight - PLOT_LEFT - INNER_PAD_X - PAD_RIGHT) / Math.max(1, curVisible - 1);
      const rel = clamp((vx - PLOT_LEFT - INNER_PAD_X) / Math.max(1e-9, curXStep), 0, curVisible - 1);
      const cursorAbs = curStart + rel;
      const f = curVisible > 1 ? rel / (curVisible - 1) : 0.5;
      const newCount = clamp(Math.round(curCount * factor), MIN_COUNT, total);
      const newStart = Math.round(cursorAbs - f * (newCount - 1));
      const newOffset = clamp(total - (newStart + newCount), 0, Math.max(0, total - newCount));
      setView({ count: newCount, offset: newOffset });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view.count, view.offset, total, plotRight, VW, PLOT_LEFT, INNER_PAD_X, PAD_RIGHT]);

  // ── Rewind controls ──────────────────────────────────────────────────────
  // Keep the latest bars in a ref so the playback interval can read them
  // without being torn down and recreated on every live tick.
  const allBarsRef = useRef(allBars);
  const rewindTimeRef = useRef(rewindTime);
  const rewindMinIdxRef = useRef(rewindMinIdx);
  const playbackLoopRef = useRef(playbackLoop);
  const subBarsRef = useRef(subBars);
  useEffect(() => {
    allBarsRef.current = allBars;
    rewindTimeRef.current = rewindTime;
    rewindMinIdxRef.current = rewindMinIdx;
    playbackLoopRef.current = playbackLoop;
    subBarsRef.current = subBars;
  });

  // Freeze the y-axis to the base window on screen (the auto-fit, or the
  // window the reader already holds) so scrubbing doesn't move it and entering
  // doesn't jump it (the user can still adjust it by hand afterward).
  const startRewind = () => {
    if (layout) setFrozenAxis({ mid: layout.baseMid, half: layout.baseHalf });
    setRewindActive(true);
    setHover(null);
  };

  // Back to live, on this chart only. exitRewind is the reader's Exit, which
  // also takes the rest of a linked board back to live.
  const leaveRewind = () => {
    setRewindActive(false);
    setRewindTime(null);
    setPlaybackActive(false);
    setFrozenAxis(null);
    setView((v) => ({ ...v, offset: 0 }));
    keepLatestInHeldWindow();
  };

  // ── Linked Rewind ── On My Dashboard every replaying chart reads one clock
  // (core/linkedRewind): another chart's Rewind, scrub, Play / Pause or Exit
  // lands here, and every Rewind action below is published back to it. The
  // clock is held inside this chart's replayable range, so the time printed
  // over the tape is always the moment the tape actually shows. A delayed chart
  // has no Rewind, so it stays live.
  const followRewind = (shared: SharedRewind) => {
    if (!live) return;
    if (!shared.active) {
      if (rewindActive) leaveRewind();
      return;
    }
    let time = shared.time;
    if (time != null && allBars.length > 0) {
      const lo = barStartMs(allBars, rewindMinIdx);
      const hi = barStartMs(allBars, allBars.length - 1) + intervalMinutes * 60 * 1000 - 1;
      if (Number.isFinite(lo) && Number.isFinite(hi)) time = clamp(time, lo, hi);
    }
    if (!rewindActive) startRewind();
    setRewindTime(time);
    setPlaybackActive(shared.playing);
  };
  const rewindLink = useLinkedRewind(followRewind, `${symbol}:${timeframe}`);

  const enterRewind = () => {
    if (allBars.length < MIN_COUNT) return;
    // Anchor at the latest bar, so the replay opens on the chart the reader was
    // just looking at and they scrub back from there. The clock sits at that
    // candle's END (the live edge), the same place a scrub to it lands.
    const time = barStartMs(allBars, allBars.length - 1) + intervalMinutes * 60 * 1000 - 1;
    startRewind();
    setRewindTime(time);
    setPlaybackActive(false);
    rewindLink?.publish({ active: true, time, playing: false });
  };

  // Play from the live edge, which is where Rewind opens, replays from the
  // earliest replayable candle (the same place Loop wraps to) instead of
  // stopping on its first tick with nothing left to play.
  const togglePlayback = () => {
    if (playbackActive) {
      setPlaybackActive(false);
      rewindLink?.publish({ playing: false });
      return;
    }
    let time = rewindTime;
    const lastIdx = allBars.length - 1;
    if (rewindTime != null && lastIdx > rewindMinIdx) {
      const liveEdge = barStartMs(allBars, lastIdx) + intervalMinutes * 60 * 1000 - 1;
      if (rewindTime >= liveEdge) time = barStartMs(allBars, rewindMinIdx);
    }
    setRewindTime(time);
    setPlaybackActive(true);
    rewindLink?.publish({ active: true, time, playing: true });
  };

  const exitRewind = () => {
    leaveRewind();
    rewindLink?.publish({ active: false });
  };

  // Speed and Loop belong to whichever chart is stepping playback, so changing
  // either here while another chart is playing the board hands playback to
  // this one.
  const takeOverPlayback = () => {
    if (rewindLink && playbackActive && !rewindLink.drives()) rewindLink.publish({ playing: true });
  };

  // Scrub lands on a fully-formed candle (clock = the candle's end), so dragging
  // shows each candle complete; Play then builds forward from there.
  const scrubToIndex = (idx: number) => {
    const arr = allBarsRef.current;
    if (arr.length === 0) return;
    const clamped = clamp(idx, rewindMinIdx, arr.length - 1);
    const time = barStartMs(arr, clamped) + intervalMinutes * 60 * 1000 - 1;
    setRewindTime(time);
    setPlaybackActive(false);
    rewindLink?.publish({ active: true, time, playing: false });
  };

  // Playback. For a candlestick chart on a timeframe with a finer interval, the
  // clock advances by that SUB-interval (walking real sub-bars, so session gaps
  // are skipped) and the right-edge candle grows smoothly; otherwise (line/area,
  // or 1-min) it advances one full candle per step. The per-candle pace is held
  // roughly constant (~700ms/candle at 1×) regardless of how many sub-steps that
  // candle is built from. Reads bars/anchor/subs from refs so the interval isn't
  // recreated on every tick, and calls setState directly so it stays pure.
  useEffect(() => {
    if (!rewindActive || !playbackActive) return;
    const bucketMs = intervalMinutes * 60 * 1000;
    const smooth = style === "candles" && subTf != null;
    const subMs = smooth && subTf ? tfMinutes(subTf) * 60 * 1000 : bucketMs;
    const stepsPerCandle = Math.max(1, Math.round(bucketMs / subMs));
    // Target one candle every ~700ms / speed, spread across its sub-steps. Past
    // MIN_TICK the tick rate is capped and we advance MULTIPLE units per tick
    // instead — so 4× and 16× stay genuinely 4×/16× (a plain tick-rate cut would
    // floor them to the same speed) without flooding React with re-renders.
    const MIN_TICK = 60;
    const msPerUnit = 700 / stepsPerCandle / playbackSpeed;
    const unitsPerTick = Math.max(1, Math.ceil(MIN_TICK / msPerUnit));
    const tickMs = Math.max(MIN_TICK, Math.round(msPerUnit * unitsPerTick));
    const id = setInterval(() => {
      // On a linked board only the chart the reader last worked steps the
      // clock; the rest follow what it publishes.
      if (rewindLink && !rewindLink.drives()) return;
      const arr = allBarsRef.current;
      const subs = subBarsRef.current;
      const prev = rewindTimeRef.current;
      const minIdx = rewindMinIdxRef.current;
      if (arr.length === 0 || prev == null) return;
      // Smooth mode with sub-bars not yet loaded: hold until they arrive rather
      // than fast-forwarding whole candles at the sub-step tick rate.
      if (smooth && subs.length === 0) return;
      const lastIdx = arr.length - 1;
      const liveEdge = barStartMs(arr, lastIdx) + bucketMs - 1;
      let next: number | null;
      if (smooth) {
        // Advance unitsPerTick real sub-bars past the clock (skips closed-hours
        // gaps, since sub-bars are session-only).
        let startI = -1;
        for (let i = 0; i < subs.length; i++) {
          if (subs[i].ms > prev) {
            startI = i;
            break;
          }
        }
        next = startI < 0 ? null : subs[Math.min(subs.length - 1, startI + unitsPerTick - 1)].ms;
      } else {
        // Per-candle: jump unitsPerTick candles forward (to the candle's end).
        let idx = 0;
        for (let i = 0; i < arr.length; i++) {
          const t = barStartMs(arr, i);
          if (Number.isFinite(t) && t <= prev) idx = i;
          else break;
        }
        next = idx >= lastIdx ? null : barStartMs(arr, Math.min(lastIdx, idx + unitsPerTick)) + bucketMs - 1;
      }
      if (next == null || next > liveEdge) {
        // Reached the live edge: loop back to the earliest replayable candle and
        // keep playing, or (loop off) stop pinned to the latest bar.
        if (playbackLoopRef.current && minIdx < lastIdx) {
          const time = barStartMs(arr, minIdx);
          setRewindTime(time);
          rewindLink?.publish({ active: true, time, playing: true });
        } else {
          setPlaybackActive(false);
          setRewindTime(liveEdge);
          rewindLink?.publish({ active: true, time: liveEdge, playing: false });
        }
        return;
      }
      // Never fall left of the replayable range.
      const minTime = barStartMs(arr, minIdx);
      const time = next < minTime ? minTime : next;
      setRewindTime(time);
      rewindLink?.publish({ active: true, time, playing: true });
    }, tickMs);
    return () => clearInterval(id);
  }, [rewindActive, playbackActive, playbackSpeed, style, subTf, intervalMinutes, rewindLink]);

  // ── Bar timer ── How far the forming candle is through its own window, as a
  // countdown beside the last price and an elapsed/remaining line in the
  // crosshair readout. Only meaningful when we are actually looking at a candle
  // that is still forming: a delayed snapshot's tip is the newest bar we HAVE
  // rather than the newest that exists, a stale futures feed is not printing
  // into it, and rewind or a panned-back view is parked on a closed one.
  const liveBarTimestamp = allBars.length > 0 ? allBars[allBars.length - 1].timestamp : null;
  // Same predicate the pinging live-price dot asserts, hoisted so the two can't
  // drift: a timer counting down beside a dot that says the tape is dead (or
  // vice versa) is worse than either signal alone. (A rewind also pulses the
  // dot, on the candle it replays, and draws no timer at all.)
  const feedIsLive = !delayed && !rewindActive && !feedStale && !!session && session !== "closed";
  const barTimerLive = overlays.barTimer && feedIsLive && atLiveEdge;
  // Ticks only while the timer is on screen — a chart with it switched off, or
  // parked in history, must not re-render once a second for nothing.
  const [barClockNow, setBarClockNow] = useState<number>(() => Date.now());
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!barTimerLive) return;
    // Re-read immediately: the stored instant went stale while the timer was
    // hidden, and without this the first second after switching it on would
    // count from whenever the chart last happened to tick.
    setBarClockNow(Date.now());
    const id = setInterval(() => setBarClockNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [barTimerLive]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const liveBarClock = barTimerLive ? barClock(liveBarTimestamp, timeframe, barClockNow) : null;

  // SVG <defs> ids must be unique per mounted chart: My Dashboard can hold two
  // Gamma Charts side by side, and duplicate ids would make both instances
  // resolve url(#…) to whichever rendered first. Strip the non-alphanumerics
  // React's useId adds so the value is safe inside a url(#…) reference.
  const defsId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const AREA_GRADIENT_ID = `zg-gc-area-${defsId}`;
  const RAIL_POS_GRADIENT_ID = `zg-gc-rail-pos-${defsId}`;
  const RAIL_NEG_GRADIENT_ID = `zg-gc-rail-neg-${defsId}`;
  const PLOT_CLIP_ID = `zg-gc-plot-clip-${defsId}`;
  const RIBBON_GLOW_ID = `zg-gc-ribbon-glow-${defsId}`;

  // Full screen: the card's slot in the page stays open at its resting height,
  // and every state of the card stays on the lifted layer (a symbol switch
  // drops it back to loading for a moment).
  const restingSlot = fsActive ? <div aria-hidden="true" className={className} style={{ height: restingH }} /> : null;
  const fsLayer: CSSProperties | undefined = fsActive ? FULLSCREEN_LAYER_STYLE : undefined;
  // Those states have no toolbar, and a phone has no Escape key.
  const fsExit = fsActive ? (
    <button type="button" onClick={fullscreen.exit} aria-label="Exit full screen" title="Exit full screen" className="zg-icon-btn" style={{ position: "absolute", top: 12, right: 12 }}>
      <Minimize2 size={16} aria-hidden />
    </button>
  ) : null;

  // ── Loading / error / empty ──────────────────────────────────────────────
  if (loading && bars.length === 0) {
    return (
      <>
        {restingSlot}
        <div className={`zg-feature-shell ${className}`} style={{ minHeight: 420, display: "grid", placeItems: "center", ...fsLayer }}>
          <LoadingSpinner />
          {fsExit}
        </div>
      </>
    );
  }
  if (error && bars.length === 0) {
    return (
      <>
        {restingSlot}
        <div className={`zg-feature-shell ${className}`} style={{ padding: 24, ...fsLayer }}>
          <ErrorMessage message={error} />
          {fsExit}
        </div>
      </>
    );
  }
  if (!layout || bars.length === 0) {
    return (
      <>
        {restingSlot}
        <div className={`zg-feature-shell ${className}`} style={{ padding: 48, textAlign: "center", color: "var(--text-secondary)", ...fsLayer }}>
          No price data available for {symbol}
          {fsExit}
        </div>
      </>
    );
  }

  const { xForIndex, yPrice, yVol, priceAxis, candleWidth, xStep } = layout;
  const lastBar = bars[bars.length - 1];
  const lastIdx = bars.length - 1;
  // The true latest bar (pool tip) — used for the accent "last price" line and
  // tag so they stay anchored to the current price even when panned into
  // history, where the last *visible* bar is older.
  const liveTip = allBars[allBars.length - 1] ?? lastBar;
  // The price that line, its tag and the dot mark. While rewinding, "current"
  // is the replay clock's: the right-edge candle, which playback builds up to
  // the clock, so the line moves with every frame and sits where the live
  // chart drew it at that moment. The pool tip would hold it on today's price.
  const lastPrice = rewindActive ? lastBar.close : liveTip.close;
  // Clamp to the visible range: a zoom can shrink bars.length while a stale
  // hover index from the previous (wider) window is still set, and indexing
  // bars[activeIdx - 1] out of range below would otherwise throw.
  const activeIdx = hover ? Math.max(0, Math.min(hover.idx, bars.length - 1)) : lastIdx;
  const activeBar = bars[activeIdx] ?? lastBar;
  const activePrevClose = activeIdx > 0 ? bars[activeIdx - 1].close : activeBar.open;
  // During rewind, "spot" is the rewound bar's close (so the regime read
  // reflects that moment); otherwise it's the live price.
  const spot = rewindActive ? lastBar.close : tape.displayPrice ?? liveTip.close;

  // Expected-range band (±1σ implied move) built from the same helper the Live
  // Bulletin uses, so the on-chart upper/lower levels match the Bulletin card
  // exactly. Live-only, and hidden during rewind (the vol index is a live "now"
  // read, not the rewound moment). Returns null when spot or vix is missing.
  const erModel =
    overlays.expectedRange && !rewindActive && vix != null && spot != null
      ? buildExpectedRange({ spot, vix, volIndex, horizon: erHorizon, callWall, putWall })
      : null;

  // "PIN · STRONG" / "· MODERATE" / "· WEAK" — the Key Levels strength moved
  // onto the chart, so the conviction travels with the level instead of living
  // only in the tile strip. The wording is core/pinStrike's, shared with the
  // Daily Replay chart's pin line and built on the same classifier the tile
  // strip uses, so no two surfaces can disagree about the same pin. Upper-cased
  // here because this chart's level tags are caps. With no active pin there is
  // nothing to qualify and the chip reads "PIN", exactly as before.
  //
  // A pin far from spot reads "PIN · FAR" instead, whatever its strength, and
  // draws dimmed (core/pinStrike pinDistance). Far is measured against the
  // DAILY expected move whichever horizon the Expected Range overlay shows,
  // and whether or not it is on: the vol index is fetched either way. Rewind
  // gets the percent fallback, for the reason the band hides there (the index
  // is a "now" read), which also reads a rewound minute exactly as the Daily
  // Replay reads it.
  const pinDist = pinDistance({
    pinStrike,
    spot,
    expectedMove: rewindActive ? null : dailyExpectedMove(spot, vix),
    symbol,
  });
  const pinFar = pinDist?.far === true;
  const pinLabel = pinLineLabel(pinStrike, pinConfidence, pinDist).toUpperCase();

  const inDomain = (v: number | null): v is number => v != null && v >= layout.dMin && v <= layout.dMax;
  // At-spot dealer gamma for the badge (see the whole-chain note at
  // wholeChainGexAtSpot). Under a live Expiry filter it is the selected book's
  // own figure: the cumulative curve its flip is a crossing of, read at spot
  // off the same bucket the levels came from, exactly as the Playbook reads it.
  // That holds with no crossing at all: a one-signed subset publishes no flip,
  // and its sign at spot is still its regime. Rewind keeps no figure.
  const netGexAtSpot = atSpotGammaForScope(
    wholeChainGexAtSpot,
    rewindActive || levelBucket != null,
    !rewindActive && levelBucket != null ? cumulativeNetGexAtSpot(levelBucket.strikes, spot) : null,
  );
  // The shared resolver behind every LONG/SHORT read on the site, so the badge
  // and the Playbook / Key Levels regime can't disagree. Unknown only when
  // there is neither an at-spot figure nor a flip to read it from.
  const longGammaRead = longGammaAtSpot(netGexAtSpot, spot, flip);
  const regimeUnknown = longGammaRead == null;
  const longGammaNow = longGammaRead ?? false;
  const chipScope = filteredExp && live && !rewindActive ? expiryScopeLabel({ selection: effectiveRailExpiries, zeroDte: railZeroDte }) : null;
  // Shaded regime bands take their orientation from the badge, not from raw
  // geometry: the band that CONTAINS spot always matches longGammaNow, so the
  // shading can't contradict the "Dealer Gamma @ Spot" badge on a lumpy /
  // non-monotonic book (see core/gammaRegime). Reduces to "long above the flip,
  // short below" on a monotonic book.
  const aboveBandIsLong = aboveFlipBandIsLong(spot, flip, longGammaNow);
  // Where the two regime bands meet, in plot coordinates. When the flip sits
  // inside the visible price range that's the flip line itself. When it sits
  // OUTSIDE it — zoomed in, panned away, or a flip simply far from the tape —
  // the split collapses onto an edge instead of the shading disappearing:
  // every visible price is then on ONE side of the flip, so that side's band
  // fills the plot and the other is zero-height. A flip above the top of the
  // scale leaves only the below-flip band on screen; a flip below the bottom
  // leaves only the above-flip band.
  const regimeSplitY =
    flip == null
      ? null
      : inDomain(flip)
        ? yPrice(flip)
        : flip > layout.dMax
          ? PAD_TOP
          : PRICE_BOTTOM;
  // Regime of the single band on screen when the flip is off-scale — same
  // aboveBandIsLong orientation as the split above, so the off-scale label
  // always agrees with the tint drawn under it.
  const offScaleRegimeIsLong =
    flip == null ? aboveBandIsLong : offScaleBandIsLong(flip, layout.dMin, aboveBandIsLong);

  // Level definitions rendered as reference lines + right-axis tags.
  // `hollow`: an outlined price tag instead of a filled one (the PD / PM set).
  // `dimmed`: a level drawn faded — a far pin (see pinDist above): a faint
  // line, a dashed chip border and an outlined axis tag, so it stays on the
  // chart as context without reading as a target.
  type LevelDef = { key: string; label: string; value: number | null; color: string; dash: string; show: boolean; hollow?: boolean; dimmed?: boolean };
  const levelDefs: LevelDef[] = [
    { key: "flip", label: "FLIP", value: flip, color: "var(--color-flip)", dash: "7 4", show: !hideStandardLevels && (splitGammaLevels ? overlays.flipLine : overlays.levels) },
    // Walls are colored by what the LEVEL does, not by the instrument behind
    // it: the call wall is resistance (bear) and the put wall is support
    // (bull). That matches the articles ("Why the call wall acts as
    // resistance" / "Why the put wall often coincides with support") and the
    // rest of the app — PairCandleChart, GammaShiftLadder and PairGammaHeatmap
    // all already draw the walls this way. The instrument convention (calls
    // green / puts red) still applies where a mark means call-vs-put
    // QUANTITY, such as the gamma rail below and GexWallsChart.
    { key: "call", label: chartWallLabel("CALL WALL", callWallTier), value: callWall, color: "var(--color-bear)", dash: "3 4", show: !hideStandardLevels && (splitGammaLevels ? overlays.callWallLine : overlays.levels) },
    { key: "put", label: chartWallLabel("PUT WALL", putWallTier), value: putWall, color: "var(--color-bull)", dash: "3 4", show: !hideStandardLevels && (splitGammaLevels ? overlays.putWallLine : overlays.levels) },
    { key: "pain", label: "MAX PAIN", value: maxPain, color: "var(--color-maxpain)", dash: "1 5", show: !hideStandardLevels && overlays.maxPain },
    { key: "king", label: "GEX KING", value: gexKing, color: "var(--color-king)", dash: "5 3", show: overlays.king },
    { key: "pin", label: pinLabel, value: pinStrike, color: "var(--color-pin)", dash: "2 3", show: !hideStandardLevels && overlays.pin, dimmed: pinFar },
    { key: "vwap", label: "VWAP", value: vwap, color: "var(--color-hazy)", dash: "6 5", show: !hideStandardLevels && overlays.vwap },
    { key: "er-high", label: "ER HIGH", value: erModel?.high ?? null, color: "var(--color-info)", dash: "2 5", show: overlays.expectedRange && erModel != null },
    { key: "er-low", label: "ER LOW", value: erModel?.low ?? null, color: "var(--color-info)", dash: "2 5", show: overlays.expectedRange && erModel != null },
    // Prior day and pre-market. These are where price has BEEN, not where
    // dealers are positioned, so they are drawn as one neutral set rather
    // than spending five more hues on a board whose colors already have to
    // stay apart in every palette (tests/chartLevelPalette): one gray ink,
    // named by their chips, with outlined tags on the axis so none reads as
    // the VWAP tag (a gray in several palettes) or as a dealer level. The
    // dash tells the prior day (long) from the pre-market (dotted). Listed
    // only while on, so the crosshair's and the strike panel's "nearest
    // level" never name a line that isn't drawn.
    ...(sessionLinesOn
      ? sessionLevels.map((l) => ({
          key: `session-${l.key}`,
          label: l.label,
          value: l.value,
          color: "var(--text-secondary)",
          dash: l.key === "pmh" || l.key === "pml" ? "1 3" : "5 3",
          show: true,
          hollow: true,
        }))
      : []),
    // A surface's own levels (the radar's plan), drawn like the rest so they
    // get a line, a chip and a decluttered axis tag.
    ...(extraLevels ?? []).map((l) => ({
      key: `extra-${l.key}`,
      label: l.label,
      value: l.value,
      color: l.color,
      dash: l.dash,
      show: true,
    })),
  ];

  // Confluence: is spot pinned to a level (within 0.12%)? Emphasize if so.
  const confluenceKey = (() => {
    let best: { key: string; d: number } | null = null;
    for (const l of levelDefs) {
      if (!l.show || l.value == null) continue;
      const d = Math.abs(l.value - spot) / Math.max(1e-9, spot);
      if (d < 0.0012 && (!best || d < best.d)) best = { key: l.key, d };
    }
    return best?.key ?? null;
  })();

  // Left-side level name chips, de-collided horizontally: when two chips would
  // land on the same line they're placed side by side (each shifted right past
  // any already-placed chip it vertically overlaps) instead of stacking on top
  // of each other. Only in-domain levels get a chip; out-of-range levels are
  // shown by their arrowed axis tag alone.
  const chipPlacements = (() => {
    // A surface with names switched off draws no chips; the axis tags stay.
    if (hideLevelNames) return [];
    const CHIP_H = 16;
    // Two coincident levels (a Pin sitting exactly on the Call Wall, say) land
    // on one row as "CALL WALL" "PIN · WEAK", and at 5px they read as a single
    // compound phrase — a support ticket where the reader took "WEAK" to be
    // qualifying the wall. Each chip has its own bordered box, so the fix is
    // just enough air between boxes for them to read as two labels. Cheap at
    // this plot width: ~70px per chip against ~1076px of plot, so even five
    // colliding levels stay well inside the right edge.
    const GAP = 10;
    const visible = levelDefs
      .filter((l): l is LevelDef & { value: number } => l.show && l.value != null && inDomain(l.value))
      .map((l) => ({ key: l.key, label: l.label, color: l.color, dimmed: l.dimmed ?? false, y: clamp(yPrice(l.value), PAD_TOP + 1, PRICE_BOTTOM - 1), w: labelWidth(l.label) }))
      .sort((a, b) => a.y - b.y);
    const placed: Array<{ key: string; label: string; color: string; dimmed: boolean; y: number; w: number; x: number }> = [];
    for (const c of visible) {
      let x = PLOT_LEFT + 6;
      for (const p of placed) {
        if (Math.abs(p.y - c.y) < CHIP_H) x = Math.max(x, p.x + p.w + GAP);
      }
      placed.push({ ...c, x });
    }
    return placed;
  })();

  // Flip status chip — why there is no FLIP line. The flip is the one level
  // whose ABSENCE is itself a question: users see an empty plot where they
  // expected a line and can't tell whether the level is off the visible scale
  // or simply wasn't resolved. The arrowed axis tag (off-scale) and the "—" in
  // the regime badge (unresolved) both answer it, but neither sits where the
  // user is looking. This says it in place.
  //   * off scale   → flip color, arrow toward it, price included so the chip
  //                   is self-sufficient
  //   * no crossing → muted, and names the SCOPE: an Expiry filter is active
  //                   and the selected expirations have no crossing of their
  //                   own. Handed `filteredExp` because that is exactly the
  //                   condition under which `flip` above came off a filtered
  //                   bucket, whose level the backend rebuilt from the subset's
  //                   strikes alone. Not a miss, and not fixed by waiting.
  //   * unresolved  → muted, no price, and the same amber "?" the dashboard
  //                   card and the Key Levels strip put beside an empty level,
  //                   carrying the same explainer (core/keyLevels): the resolver
  //                   DECLINED to publish, and on ES / NQ which chain missed.
  // Label and copy are pure (core/flipStatusChip); only the placement is the
  // chart's. Pinned to the edge the flip lies beyond, so the chip points at the
  // off-screen level rather than floating mid-plot. Two things already own the
  // top-left of the plot: the OHLC readout (an absolutely-positioned div
  // painted OVER the svg — a chip up there is invisible, not just crowded) and
  // the centered off-scale regime caption. So the top slot sits below both, and
  // either blank-flip case — neither has a direction to point in, and neither
  // gets a caption since the regime band needs a flip — is parked at the bottom
  // edge, the one corner nothing else claims. De-collided against the level chips the same
  // way they de-collide against each other: shifted right past any chip whose
  // row this one would land in.
  const flipChip = (() => {
    if (!overlays.levels) return null;
    const aboveView = flip != null && flip > layout.dMax;
    const chip = flipStatusChip({
      flip,
      onScreen: inDomain(flip),
      aboveView,
      formatPrice: fmtPrice,
      symbol,
      filtered: filteredExp,
    });
    if (!chip) return null;
    const y = chip.kind === "off-scale" && aboveView ? PAD_TOP + 46 : PRICE_BOTTOM - 10;
    const x = chipPlacements.reduce(
      (acc, c) => (Math.abs(c.y - y) < 16 ? Math.max(acc, c.x + c.w + 5) : acc),
      PLOT_LEFT + 6,
    );
    // Keyed off off-scale rather than off a single blank kind: both blank-flip
    // chips are muted and dashed, because neither has a line on the plot to
    // match a color to.
    const drawn = chip.kind === "off-scale";
    return { ...chip, x, y, w: labelWidth(chip.label), drawn, color: drawn ? "var(--color-flip)" : "var(--text-muted)" };
  })();

  // "NO ACTIVE PIN", where the Pin line would be. Without it the pin's absence
  // was silent on this chart alone (the Key Levels strip and the tiles say "No
  // active pin"), and a member took the missing line for a pin hidden behind
  // the Put Wall. Coincident levels never hide each other here: each gets its
  // own chip and its own axis tag. The rule for when the absence is a reading
  // is core/pinStrike's: live data, the source answered, the layer on.
  //
  // A status, not a level, so it is gray and dashed like the blank-flip chip
  // and parks on the same bottom row, past it and past any level chip there.
  // Its text is --text-secondary at full strength, not the flip chip's faded
  // --text-muted, which reads below 4.5:1 in most light palettes.
  const pinChip = (() => {
    if (hideLevelNames || hideStandardLevels) return null;
    const shown = showsPinAbsent({
      pinStrike,
      layerOn: overlays.pin,
      live: live && !snapshot,
      sourceLoaded: rewindActive ? rewindBucket != null : gexSummary != null,
    });
    if (!shown) return null;
    const label = PIN_ABSENT_LABEL.toUpperCase();
    const y = PRICE_BOTTOM - 10;
    let x = PLOT_LEFT + 6;
    for (const c of chipPlacements) {
      if (Math.abs(c.y - y) < 16) x = Math.max(x, c.x + c.w + 10);
    }
    // Past the flip chip, and past the "?" beside it (4 units off, 14 wide).
    if (flipChip && Math.abs(flipChip.y - y) < 16) {
      x = Math.max(x, flipChip.x + flipChip.w + (flipChip.explain ? 18 : 0) + 10);
    }
    return { label, x, y, w: labelWidth(label), tooltip: PIN_ABSENT_DETAIL };
  })();

  // Line/area path for the close series (used by line + area styles).
  const closePath = bars.map((b, i) => `${i === 0 ? "M" : "L"} ${xForIndex(i).toFixed(1)} ${yPrice(b.close).toFixed(1)}`).join(" ");
  const areaPath = `${closePath} L ${xForIndex(lastIdx).toFixed(1)} ${PRICE_BOTTOM} L ${xForIndex(0).toFixed(1)} ${PRICE_BOTTOM} Z`;
  const seriesUp = lastBar.close >= bars[0].open;
  const seriesColor = seriesUp ? "var(--color-bull)" : "var(--color-bear)";

  // About one clock label per 64 units of compact tape; nine across the board.
  // About one clock label per 64 units of compact tape, and one per 110 on the
  // desktop board, where the full-width board fits its nine.
  const timeLabelTarget = compact
    ? Math.max(3, Math.floor((plotRight - PLOT_LEFT) / 64))
    : Math.min(9, Math.max(4, Math.floor((plotRight - PLOT_LEFT) / 110)));
  const timeLabelEvery = Math.max(1, Math.ceil(bars.length / timeLabelTarget));

  // Crosshair-price gamma context for the floating readout.
  const hoverGex = hover ? gexAtPrice(hover.price) : null;
  // Wording for the crosshair gamma section, shared by the tape's readout and
  // the strike panel's card. On the per-strike density it names what the
  // number is and says outright that the regime lives on the band / badge.
  const gammaReadoutTitle = (price: number) =>
    profileIsStrikeDensity ? `STRIKE Γ NEAR ${fmtPrice(price)}` : `GAMMA @ ${fmtPrice(price)}`;
  const gammaReadoutLabel = profileIsStrikeDensity ? "Net Γ at nearby strikes" : "Net dealer Γ";
  // The ribbon orb under the cursor: the hovered bar's bucket, the strike lane
  // nearest the hovered price (within half a lane), its net gamma and its
  // weight against the heaviest strike on screen — the same numbers the orb
  // was drawn from, so the readout explains exactly what is on the tape.
  const hoverRibbon = (() => {
    if (!hover || !ribbonLayer || ribbonLayer.maxAbs <= 0) return null;
    const bar = bars[hover.idx];
    if (!bar) return null;
    const ms = new Date(bar.timestamp).getTime();
    if (!Number.isFinite(ms)) return null;
    const bucket = gexByTs.get(ribbonBucketKey(ms));
    if (!bucket || !Array.isArray(bucket.strikes)) return null;
    const halfLane = (ribbonLayer.strikeStep ?? 1) / 2;
    let best: { strike: number; net: number } | null = null;
    for (const row of bucket.strikes) {
      const strike = levelOrNull(row.strike);
      const net = levelOrNull(row.net_gamma);
      if (strike == null || net == null || net === 0) continue;
      const dist = Math.abs(strike - hover.price);
      if (dist > halfLane) continue;
      if (!best || dist < Math.abs(best.strike - hover.price)) best = { strike, net };
    }
    if (!best) return null;
    const norm = Math.abs(best.net) / ribbonLayer.maxAbs;
    return { ...best, norm, tier: tierFor(norm), drawn: norm >= RIBBON_MIN_NORM };
  })();
  const hoverCentroid = hover && centroidPoints ? centroidPoints[Math.max(0, Math.min(hover.idx, bars.length - 1))] ?? null : null;
  // Each EMA that is on, at the hovered candle: null before the line starts.
  const hoverEma =
    hover && emaVisible && emaVisible.length > 0
      ? emaVisible.map((line) => ({ slot: line.slot, length: line.length, value: line.values[Math.max(0, Math.min(hover.idx, bars.length - 1))] ?? null }))
      : null;
  const nearestLevel = hover ? nearestDrawnLevel(levelDefs, hover.price) : null;

  // ── Strike panel hover ── what the card on the panel describes. The pointer
  // snaps to the nearest strike the panel draws, and every figure comes off the
  // rows its bars and silhouette were drawn from, so the card can only describe
  // what is on the panel. `smoothed` is the silhouette's own reading at that
  // strike: the same curve the tape's crosshair card reads a price off. With no
  // strikes to snap to (the whole-chain curve drawn while the timeseries seeds)
  // it is all the card has, read at the pointer.
  const panelFocus = (() => {
    if (!inPanel || !panelHover || !railDomain) return null;
    const inView = panelRows.filter((r) => r.price >= railDomain.min && r.price <= railDomain.max);
    const strike = nearestStrike(inView, panelHover.price);
    const price = strike ? strike.price : panelHover.price;
    const smoothed = profilePoints.length > 0 ? gexAtPrice(price) : null;
    if (!strike && smoothed == null) return null;
    return { strike, price, smoothed, inView };
  })();
  // The bar views dim every strike but the one being read, as the tape dims
  // every volume bar but the hovered one.
  const railFocusPrice = panelFocus?.strike && effectiveRailMode !== "silhouette" ? panelFocus.strike.price : null;

  // Session chip. The futures swap takes over the "same spot" a cash-closed
  // index would read CLOSED: FUTURES when the future is trading, CLOSED only
  // when the index is outside the cash session AND no future is available.
  const sessionBadge = rewindActive
    ? { label: "◀ REWIND", color: "var(--color-accent-hot)" }
    : delayed
      ? { label: "◷ DELAYED ~15 MIN", color: "var(--color-warning)" }
      : feedBehind
        ? { label: `◷ ${futuresDelayLabel(feedAgeSeconds)}`, color: "var(--color-warning)" }
        : futuresSwap
          ? { label: "◆ FUTURES", color: "var(--color-brand-coral)" }
          : chartSessionLabel(session);

  // Freshness line under the headline price.
  //  • Delayed: the snapshot's repaired "as of" (the delayed tape's freshest
  //    bar, full date + time), so a visitor sees it's ~15 min old — not frozen.
  //  • Live + trading session: the realtime instant the last tick landed, to the
  //    second, so the stream doesn't look like it only refreshes once a minute.
  //  • Live + market closed: nothing is streaming, so show the last print's data
  //    time ("as of") rather than a bogus live clock.
  const dataStamp = fmtEtStamp(quoteTs); // data time (minute-aligned)
  const liveStamp = fmtEtClock(liveUpdatedAt); // realtime tick receipt, to the second
  // The overnight future is actively trading even though the cash index reports
  // session='closed', so treat the futures swap as a live session for freshness.
  //  • Live session but a DELAYED feed (ES/NQ on the delayed CME package): the
  //    wall-clock receipt is the moment the poll returned, not the moment the
  //    price traded. Showing it to the second next to a ten-minute-old price is
  //    the most precise-looking lie on the page, so fall back to the bar's own
  //    time, which is what "as of" has always meant here.
  const liveSessionActive =
    !delayed && !rewindActive && !feedStale && (futuresSwap || (!!session && !/closed/i.test(session)));
  const freshnessLabel = delayed
    ? dataStamp && `Delayed quote · as of ${dataStamp}`
    : liveSessionActive
      ? liveStamp && `Updated ${liveStamp}`
      : dataStamp && `As of ${dataStamp}`;

  // Header big number: the headline reading (live during the cash session; the
  // frozen 4 PM close in pre/after-hours; the future when swapped) — or the
  // scrub bar's close while rewinding. Change/percent come from `headline` too.
  const headlinePrice = rewindActive ? spot : headline.displayPrice ?? spot;

  // ── Prior-day / pre-market row ── PDH · PDL · PDC · PMH · PML, printed above
  // the tape whenever there is data, with the switch for their lines at the
  // end of it. The numbers are always on; the lines are opt-in (see
  // DEFAULT_OVERLAYS). Shared by the desktop readout and the compact strip.
  const sessionLevelItems = sessionLevels.map((l) => (
    <span key={`sl-${l.key}`} title={`${l.name}: ${fmtPrice(l.value)}`} style={{ whiteSpace: "nowrap" }}>
      <span style={{ color: "var(--text-muted)" }}>{l.label}</span>{" "}
      <span style={{ fontWeight: 600, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>{fmtPrice(l.value)}</span>
    </span>
  ));
  const sessionLinesToggle = (
    <button
      type="button"
      onClick={() => setOverlays((o) => ({ ...o, sessionLevels: !o.sessionLevels }))}
      aria-pressed={overlays.sessionLevels}
      aria-label={overlays.sessionLevels ? "Hide the prior-day and pre-market lines" : "Draw the prior-day and pre-market levels on the chart"}
      title={overlays.sessionLevels ? "Hide these lines from the chart" : "Draw these levels on the chart"}
      style={{
        display: "inline-flex",
        alignItems: "center",
        // A bigger target for a finger without moving the row around it.
        padding: 5,
        margin: -3,
        border: 0,
        background: "transparent",
        cursor: "pointer",
        color: overlays.sessionLevels ? "var(--text-primary)" : "var(--text-muted)",
      }}
    >
      {overlays.sessionLevels ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}
    </button>
  );

  // ── Gamma structure rail (net silhouette or per-strike bars) ────────────
  // Built here rather than inline in the SVG below because it has two homes:
  // the chart's own rail column, and — when the page panels it — a portal of
  // its own beside the tape. Same node, same numbers, two mounts.
  // The rail's own view controls — the four gamma-by-strike views and the
  // on-bar $ labels. Live only: the delayed snapshot carries no per-strike
  // call/put split, so `effectiveRailMode` is pinned to the silhouette there
  // and a mode switch would be a control over nothing.
  const railViewControls = live ? (
    <>
      <div className="zg-gc-seg" role="tablist" aria-label="Gamma rail view">
        {([
          ["silhouette", "Silhouette"],
          ["net", "Net"],
          ["split", "Split"],
          ["combined", "Combined"],
        ] as Array<[RailMode, string]>).map(([m, lbl]) => (
          <button key={m} type="button" className="zg-gc-seg-btn" data-active={railMode === m} onClick={() => setRailMode(m)} aria-pressed={railMode === m}>
            {lbl}
          </button>
        ))}
      </div>
      {railMode !== "silhouette" && (
        <OverlayPill label="Labels" color="var(--text-secondary)" active={railLabels} onClick={() => setRailLabels((v) => !v)} />
      )}
    </>
  ) : null;

  // After the close the rail's bucket is the closing book without the
  // contracts that expired at the bell, and its walls were re-picked from what
  // survived (core/expiredAtClose). Say so beside the rail: the bars change at
  // the bell with no price action, and this is why.
  const railExpiredDates = snapshot
    ? snapshot.strikesExpiredExcluded ?? null
    : rewindActive
      ? rewindBucket?.expired_excluded ?? null
      : live
        ? liveGexBucket?.expired_excluded ?? null
        : null;
  // Plain, not memoized: this sits below the component's early return, and
  // the note is a few string operations.
  const railExpiredNote = expiredAtCloseNote(expiredExcludedDates({ expired_excluded: railExpiredDates }));
  const railExpiredChip = railExpiredNote ? (
    <span
      className="zg-chip"
      style={{ ["--chip-color" as string]: "var(--text-secondary)" }}
      title={railExpiredNote.detail}
    >
      {railExpiredNote.label}
    </span>
  ) : null;

  const railGradSuffix = inPanel ? "-panel" : "";
  // ── Strike axis (panel only) ── a small label per strike down the panel's
  // left edge, stepping to every 2nd / 5th / 10th... strike when zoomed out
  // too far for them all to fit (core/strikeAxis). The strike being read is
  // always labeled, emphasized, level with the guide line.
  const strikeAxis =
    inPanel && strikeAxisW > 0
      ? strikeAxisLabels({
          strikes: panelRows.map((r) => r.price),
          yFor: yPrice,
          minGap: STRIKE_AXIS_MIN_GAP,
          yMin: panelVb.y + STRIKE_AXIS_FONT / 2,
          yMax: panelVb.y + panelVb.h - STRIKE_AXIS_FONT / 2,
          focus: panelFocus?.strike?.price ?? null,
        })
      : null;
  const railGroup =
    railOn && (effectiveRailMode === "silhouette" ? rail : railBars) ? (
      <g>
        {/* Inline, the rail is a column inside the chart and needs its own
            ground and title. Panelled, the page supplies the card and a real
            HTML header above it, so both would be a card drawn inside a card. */}
        {!inPanel && (
          <>
            <rect x={railLeft - 6} y={PAD_TOP} width={railRight - railLeft + 12} height={PRICE_BOTTOM - PAD_TOP} fill="color-mix(in srgb, var(--text-primary) 3%, transparent)" />
            {compact ? (
              // A ~60-unit column cannot carry the full title (or its mode
              // suffixes — the Layers panel names the mode); one word does.
              <text x={(railLeft + railRight) / 2} y={PAD_TOP - 8} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={9} letterSpacing="0.1em" fill={filteredExp ? "var(--color-warning)" : "var(--text-muted)"}>
                GAMMA
              </text>
            ) : (
            // Centred over the full-width rail. A rail narrowed to its card
            // (desktopCanvas) cannot hold the title, which ran off the board's
            // right edge, so there it right-aligns to the rail and extends
            // left over the empty axis column instead.
            <text
              x={railRight - railLeft < DESKTOP_RAIL_W ? railRight : (railLeft + railRight) / 2}
              y={PAD_TOP - 6}
              textAnchor={railRight - railLeft < DESKTOP_RAIL_W ? "end" : "middle"}
              fontFamily="var(--font-mono)"
              fontSize={10}
              letterSpacing="0.12em"
              fill="var(--text-muted)"
            >
              DEALER GAMMA BY STRIKE
              {effectiveRailMode !== "silhouette" && (
                <tspan fill="var(--text-secondary)">{`  ·  ${effectiveRailMode === "net" ? "NET" : effectiveRailMode === "split" ? "CALL / PUT" : "COMBINED"}`}</tspan>
              )}
              {railStackingActive && <tspan fill="var(--text-muted)">{"  ·  BY EXPIRY"}</tspan>}
              {filteredExp && <tspan fill="var(--color-warning)">{"  ·  FILTERED"}</tspan>}
              {railZeroDte.widenedToAll && (
                <tspan fill="var(--color-warning)">{"  ·  ALL EXPIRIES (NO 0DTE TODAY)"}</tspan>
              )}
              {railExpiredNote && (
                <tspan fill="var(--text-secondary)">
                  {`  ·  ${railExpiredNote.label.toUpperCase()}`}
                  <title>{railExpiredNote.detail}</title>
                </tspan>
              )}
            </text>
            )}
          </>
        )}
        {/* zero baseline */}
        <line
          x1={railCenter}
          x2={railCenter}
          y1={inPanel ? panelVb.y : PAD_TOP}
          y2={inPanel ? panelVb.y + panelVb.h : PRICE_BOTTOM}
          stroke="var(--border-strong)"
          strokeWidth={1}
          opacity={0.5}
        />

        {/* smoothed net silhouette */}
        {effectiveRailMode === "silhouette" && rail && (
          <>
            <path d={rail.posPath} fill={`url(#${RAIL_POS_GRADIENT_ID}${railGradSuffix})`} />
            <path d={rail.negPath} fill={`url(#${RAIL_NEG_GRADIENT_ID}${railGradSuffix})`} />
            <path d={rail.edge} fill="none" stroke="var(--text-secondary)" strokeWidth={1} opacity={0.35} />
            {[{ p: rail.callPeak, c: "var(--color-bull)" }, { p: rail.putPeak, c: "var(--color-bear)" }].map(({ p, c }, i) => (
              <circle key={`peak-${i}`} cx={rail.xFor(p.gex)} cy={rail.yFor(p.price)} r={2.6} fill={c} />
            ))}
          </>
        )}

        {/* discrete per-strike bars */}
        {effectiveRailMode !== "silhouette" &&
          railBars &&
          railBars.inView.map((s) => {
            const y = yPrice(s.price);
            const h = railBars.barH;
            const focusOpacity = railFocusPrice == null || s.price === railFocusPrice ? undefined : 0.5;
            if (effectiveRailMode === "net") {
              const w = railBars.wFor(s.netGex);
              const pos = s.netGex >= 0;
              const c = pos ? "var(--color-bull)" : "var(--color-bear)";
              return (
                <g key={`bar-${s.price}`} opacity={focusOpacity}>
                  <rect x={pos ? railCenter : railCenter - w} y={y - h / 2} width={Math.max(0, w)} height={h} fill={c} opacity={0.85} />
                  {railBars.showLabels && s.netGex !== 0 && (
                    <RailBarLabel x={clamp((pos ? railCenter + w : railCenter - w) + (pos ? 3 : -3), railLeft + 2, railRight - 2)} y={y + 3} anchor={pos ? "start" : "end"} color={levelInk(c)} text={fmtGex(s.netGex)} />
                  )}
                </g>
              );
            }
            const cw = railBars.wFor(s.callGex);
            const pw = railBars.wFor(s.putGex);
            const netW = railBars.wFor(s.netGex);
            const netPos = s.netGex >= 0;
            // Live edge → subdivide the authoritative call/put widths
            // by expiration (nearest at the baseline, faintest at the
            // tip); otherwise, or at a strike the snapshot doesn't
            // cover, draw the single aggregate bars.
            const st = railStackingActive ? railStackedByStrike.get(Math.round(s.price * 100)) : undefined;
            const callSegs = st
              ? railStackSegments(`callseg-${s.price}`, st.call, 1, Math.max(0, cw), y, h, "var(--color-bull)")
              : null;
            const putSegs = st
              ? railStackSegments(`putseg-${s.price}`, st.put, -1, Math.max(0, pw), y, h, "var(--color-bear)")
              : null;
            return (
              <g key={`bar-${s.price}`} opacity={focusOpacity}>
                {callSegs ?? (
                  <rect x={railCenter} y={y - h / 2} width={Math.max(0, cw)} height={h} fill="var(--color-bull)" opacity={RAIL_BAR_OPACITY} />
                )}
                {putSegs ?? (
                  <rect x={railCenter - pw} y={y - h / 2} width={Math.max(0, pw)} height={h} fill="var(--color-bear)" opacity={RAIL_BAR_OPACITY} />
                )}
                {/* Net overlay: same thickness as the call/put bars (the
                    split tip still shows past it), matching the GEX Strike
                    Profile's Combined view. */}
                {effectiveRailMode === "combined" && s.netGex !== 0 && (
                  <rect x={netPos ? railCenter : railCenter - netW} y={y - h / 2} width={Math.max(0, netW)} height={h} fill={NET_BAR_COLOR} opacity={0.85} />
                )}
                {railBars.showLabels && s.callGex !== 0 && (
                  <RailBarLabel x={clamp(railCenter + cw + 3, railLeft + 2, railRight - 2)} y={y + 3} anchor="start" color={levelInk("var(--color-bull)")} text={fmtGex(s.callGex)} />
                )}
                {railBars.showLabels && s.putGex !== 0 && (
                  <RailBarLabel x={clamp(railCenter - pw - 3, railLeft + 2, railRight - 2)} y={y + 3} anchor="end" color={levelInk("var(--color-bear)")} text={fmtGex(s.putGex)} />
                )}
              </g>
            );
          })}

        {strikeAxis && (
          <g pointerEvents="none">
            <line x1={strikeAxisW} x2={strikeAxisW} y1={panelVb.y} y2={panelVb.y + panelVb.h} stroke="var(--border-subtle)" strokeWidth={1} />
            {strikeAxis.slot >= STRIKE_AXIS_MINOR_MIN_SLOT &&
              strikeAxis.strikes.map((s) => (
                <line key={`sax-minor-${s.price}`} x1={strikeAxisW - 2} x2={strikeAxisW} y1={s.y} y2={s.y} stroke="var(--border-strong)" strokeWidth={1} opacity={0.5} />
              ))}
            {strikeAxis.labels.map((l) => (
              <g key={`sax-${l.price}`}>
                <line x1={strikeAxisW - 4} x2={strikeAxisW} y1={l.y} y2={l.y} stroke={l.focus ? "var(--text-secondary)" : "var(--border-strong)"} strokeWidth={1} />
                <text
                  x={strikeAxisW - 6}
                  y={l.y}
                  dy="0.35em"
                  textAnchor="end"
                  fontFamily="var(--font-mono)"
                  fontSize={STRIKE_AXIS_FONT}
                  fontWeight={l.focus ? 600 : 400}
                  fill={l.focus ? "var(--text-primary)" : "var(--text-muted)"}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {l.text}
                </text>
              </g>
            ))}
          </g>
        )}

        {/* Flip zero-crossing tie-line. Inline it reaches back past the rail's
            ground toward the plot; in a panel there is nothing to reach to, so
            it stays inside the box. */}
        {inDomain(flip) && (
          <line x1={inPanel ? railLeft : railLeft - 6} x2={railRight} y1={yPrice(flip)} y2={yPrice(flip)} stroke="var(--color-flip)" strokeWidth={1} strokeDasharray="2 3" opacity={0.6} />
        )}
      </g>
    ) : null;

  // ── Strike panel hover: guide line, card, pointer ───────────────────────
  // The guide is the tape crosshair's horizontal line, drawn across the panel
  // at the strike being read. On the silhouette a dot marks where the curve
  // crosses it, the way the call and put peaks are marked.
  const panelGuide = panelFocus ? (
    <g pointerEvents="none">
      <line x1={railLeft} x2={railRight} y1={yPrice(panelFocus.price)} y2={yPrice(panelFocus.price)} stroke="var(--text-secondary)" strokeWidth={1} strokeDasharray="3 3" opacity={0.6} />
      {effectiveRailMode === "silhouette" && rail && panelFocus.smoothed != null && (
        <circle
          cx={rail.xFor(panelFocus.smoothed)}
          cy={yPrice(panelFocus.price)}
          r={2.6}
          fill={panelFocus.smoothed >= 0 ? "var(--color-bull)" : "var(--color-bear)"}
          stroke="var(--bg-card)"
          strokeWidth={1}
        />
      )}
    </g>
  ) : null;

  // The card is the tape's crosshair card, same box, type and rows: a muted
  // line saying which moment and which book, a titled section, a grid of
  // figures, a rule, then what the figures mean here.
  const panelCard = (() => {
    if (!panelFocus) return null;
    const { strike, price, smoothed, inView } = panelFocus;
    const bucketTs = rewindActive ? rewindBucket?.timestamp : live ? liveGexBucket?.timestamp : null;
    const when = delayed
      ? "Delayed ~15 min"
      : bucketTs
        ? `${new Date(bucketTs).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET`
        : "Live";
    // The book the rows came from. Only with rows: the whole-chain curve drawn
    // while the timeseries seeds does not follow the Expiry filter.
    const scope = !strike ? null : delayed ? "All expiries" : expiryScopeLabel({ selection: effectiveRailExpiries, zeroDte: railZeroDte });
    const signColor = (v: number) => (v >= 0 ? "var(--color-bull)" : "var(--color-bear)");
    const rowStyle: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 11, fontVariantNumeric: "tabular-nums", marginTop: 2 };
    const sectionTitle = (text: string, color: string) => (
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", color, marginBottom: 4 }}>{text}</div>
    );
    const rule = <div style={{ height: 1, background: "var(--border-subtle)", margin: "7px 0" }} />;

    if (!strike) {
      // Nothing to snap to: the curve's reading at the pointer, exactly as the
      // tape's card gives it.
      return (
        <>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--text-muted)", marginBottom: 5 }}>{when}</div>
          {sectionTitle(gammaReadoutTitle(price), "var(--color-brand-primary)")}
          {smoothed != null && (
            <>
              <div className="flex items-center justify-between" style={{ ...rowStyle, marginTop: 0 }}>
                <span style={{ color: "var(--text-secondary)" }}>{gammaReadoutLabel}</span>
                <span style={{ fontWeight: 600, color: signColor(smoothed) }}>{fmtGex(smoothed)}</span>
              </div>
              {profileIsStrikeDensity ? (
                <div style={{ ...rowStyle, color: "var(--text-muted)" }}>Not the regime &middot; see the shaded band</div>
              ) : (
                <div className="flex items-center justify-between" style={rowStyle}>
                  <span style={{ color: "var(--text-secondary)" }}>Regime</span>
                  <span style={{ fontWeight: 600, color: signColor(smoothed) }}>{smoothed >= 0 ? "Long Γ" : "Short Γ"}</span>
                </div>
              )}
            </>
          )}
        </>
      );
    }

    // Figures: gamma down the left, open interest down the right. The delayed
    // snapshot has no call/put split, so there it is net gamma and OI alone.
    const oi = (v: number | null) => (v == null ? "—" : fmtVol(v));
    const hasOi = strike.callOi != null || strike.putOi != null;
    const putCall = strike.callOi != null && strike.putOi != null && strike.callOi > 0 ? (strike.putOi / strike.callOi).toFixed(2) : "—";
    const cells: Array<{ k: string; v: string; color?: string }> = [];
    if (strike.callGex != null && strike.putGex != null) {
      cells.push({ k: "Call Γ", v: fmtGex(strike.callGex), color: "var(--color-bull)" });
      if (hasOi) cells.push({ k: "Call OI", v: oi(strike.callOi) });
      cells.push({ k: "Put Γ", v: fmtGex(strike.putGex), color: "var(--color-bear)" });
      if (hasOi) cells.push({ k: "Put OI", v: oi(strike.putOi) });
      cells.push({ k: "Net Γ", v: fmtGex(strike.netGex), color: signColor(strike.netGex) });
      if (hasOi) cells.push({ k: "P/C OI", v: putCall });
    } else {
      cells.push({ k: "Net Γ", v: fmtGex(strike.netGex), color: signColor(strike.netGex) });
      if (hasOi) cells.push({ k: "P/C OI", v: putCall }, { k: "Call OI", v: oi(strike.callOi) }, { k: "Put OI", v: oi(strike.putOi) });
    }

    const share = shareOfPeak(inView, strike.netGex);
    const fromSpot = strike.price - spot;
    const fromSpotSign = fromSpot >= 0 ? "+" : "−";
    const fromSpotText =
      Math.abs(fromSpot) < 0.005
        ? "at spot"
        : `${fromSpotSign}${fmtPrice(Math.abs(fromSpot))} (${fromSpotSign}${Math.abs((fromSpot / spot) * 100).toFixed(2)}%)`;
    const levels = levelsForStrike(levelDefs, strike.price);
    // The per-expiration split behind the Split / Combined segments, only
    // where those segments are drawn (a call/put view, live or rewound).
    const split = railStackingActive ? railStackedByStrike.get(Math.round(strike.price * 100)) : undefined;
    const byExpiry =
      split && strike.callGex != null && strike.putGex != null
        ? expiryBreakdown({
            callGex: strike.callGex,
            putGex: strike.putGex,
            call: split.call,
            put: split.put,
            order: railStackExpiries,
            maxRows: PANEL_CARD_EXPIRY_ROWS,
          })
        : null;
    const sides = (call: number, put: number) => (
      <span style={{ fontWeight: 600 }}>
        <span style={{ color: "var(--color-bull)" }}>{fmtGex(call)}</span>
        <span style={{ color: "var(--text-muted)" }}> / </span>
        <span style={{ color: "var(--color-bear)" }}>{fmtGex(put)}</span>
      </span>
    );

    return (
      <>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--text-muted)", marginBottom: 5 }}>
          {when}
          {scope && ` · ${scope}`}
        </div>
        {sectionTitle(`STRIKE ${fmtPrice(strike.price)}`, "var(--color-brand-primary)")}
        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5" style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
          {cells.map((c) => (
            <Row key={c.k} k={c.k} v={c.v} color={c.color} />
          ))}
        </div>
        {rule}
        {effectiveRailMode === "silhouette" && smoothed != null && (
          <div className="flex items-center justify-between gap-3" style={{ ...rowStyle, marginTop: 0, marginBottom: 2 }}>
            <span style={{ color: "var(--text-secondary)" }}>Smoothed net &#915;</span>
            <span style={{ fontWeight: 600, color: signColor(smoothed) }}>{fmtGex(smoothed)}</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3" style={{ ...rowStyle, marginTop: 0 }}>
          <span style={{ color: "var(--text-secondary)" }}>
            {strike.netGex > 0 ? "Long Γ · magnet / brake" : strike.netGex < 0 ? "Short Γ · accelerant" : "No net Γ"}
          </span>
          <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{share != null ? `${Math.round(share * 100)}% of max` : "—"}</span>
        </div>
        <div className="flex items-center justify-between gap-3" style={rowStyle}>
          <span style={{ color: "var(--text-secondary)" }}>From spot</span>
          <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{fromSpotText}</span>
        </div>
        {levels.map((l) => (
          <div key={l.key} className="flex items-center justify-between gap-3" style={rowStyle}>
            <span style={{ color: "var(--text-secondary)" }}>{l.label}</span>
            <span style={{ fontWeight: 600, color: l.color }}>{l.dist <= 0 ? "at" : `${fmtPrice(l.dist)} away`}</span>
          </div>
        ))}
        {byExpiry && (
          <>
            {rule}
            {sectionTitle("BY EXPIRATION", "var(--text-secondary)")}
            {byExpiry.rows.map((r, i) => (
              <div key={r.exp} className="flex items-center justify-between gap-3" style={{ ...rowStyle, marginTop: i === 0 ? 0 : 2 }}>
                <span style={{ color: "var(--text-muted)" }}>{dteLabel(r.exp, railSplitDayKey)}</span>
                {sides(r.call, r.put)}
              </div>
            ))}
            {byExpiry.rest && (
              <div className="flex items-center justify-between gap-3" style={rowStyle}>
                <span style={{ color: "var(--text-muted)" }}>+{byExpiry.rest.count} later</span>
                {sides(byExpiry.rest.call, byExpiry.rest.put)}
              </div>
            )}
          </>
        )}
      </>
    );
  })();

  // A mouse reads the panel by hovering it. A finger has no hover, so a tap
  // puts the card down and the next tap lifts it, the tape's touch grammar.
  // The panel claims no gestures, so a swipe across it still scrolls the page.
  const panelPointAt = (e: ReactPointerEvent<SVGSVGElement>, touch: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // The panel's viewBox is in the chart's own y units (see panelVb), so the
    // tape's priceForY reads it as is.
    const price = layout.priceForY(panelVb.y + (y / rect.height) * panelVb.h);
    setPanelHover({ price, x, y, w: rect.width, h: rect.height, touch });
  };
  const handlePanelPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== "touch") panelPointAt(e, false);
  };
  const handlePanelPointerLeave = (e: ReactPointerEvent<SVGSVGElement>) => {
    // A finger "leaves" as it lifts, which must not take its card down.
    if (e.pointerType !== "touch") setPanelHover(null);
  };
  const handlePanelPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") panelTapRef.current = { x: e.clientX, y: e.clientY };
  };
  const handlePanelPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== "touch") return;
    const start = panelTapRef.current;
    panelTapRef.current = null;
    if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;
    if (panelHover) setPanelHover(null);
    else panelPointAt(e, true);
  };

  // ── Toolbar ── The symbol is switched from the title above (ChartSymbolMenu).
  // Below it, one row: timeframe, price style, Layers, Expiry, and Reset / Save
  // / Full screen on the right. Everything the chart can draw sits in the
  // Layers panel, so toggling a layer or one of its settings never reflows
  // the row. The compact canvas lays the same pieces out on two rows.
  const timeframeControl = live ? (
    <div className="zg-gc-seg" role="tablist" aria-label="Timeframe">
      {(fourMinuteCandles ? ALL_TIMEFRAMES : TIMEFRAMES).map((t) => (
        <button key={t.value} type="button" className="zg-gc-seg-btn" data-active={t.value === timeframe} onClick={() => setTimeframe(t.value)} aria-pressed={t.value === timeframe}>
          {t.label}
        </button>
      ))}
    </div>
  ) : (
    // The delayed public snapshot is fixed to one symbol and timeframe
    // (switching needs data the snapshot lacks), so it names them and offers
    // the live chart instead.
    <>
      <span className="zg-chip" style={{ ["--chip-color" as string]: "var(--text-secondary)" }}>
        {symbol} · {ALL_TIMEFRAMES.find((t) => t.value === timeframe)?.label}
      </span>
      <a
        href="/register"
        className="zg-gc-pill"
        data-active
        style={{ ["--pill-color" as string]: "var(--color-warning)", textDecoration: "none" }}
      >
        Unlock live · all symbols & timeframes →
      </a>
    </>
  );
  const styleControl = (
    <div className="zg-gc-seg" role="tablist" aria-label="Price style">
      {PRICE_STYLES.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          className="zg-gc-seg-btn zg-gc-seg-btn--icon"
          data-active={value === style}
          onClick={() => setStyle(value)}
          aria-pressed={value === style}
          aria-label={label}
          title={label}
        >
          <Icon size={15} strokeWidth={1.9} aria-hidden />
        </button>
      ))}
    </div>
  );

  // ── Layers ── The panel's switches for THIS surface. A layer the surface
  // forces off is not offered at all. One that can't be drawn on this feed,
  // symbol or timeframe stays in its place, dimmed, and says why, so the panel
  // doesn't rearrange itself when the symbol or timeframe changes.
  const layerUnavailable = (key: ChartOverlayKey): string | undefined => {
    switch (key) {
      // The snapshot's 180 candles are too few for a 200 (see emaOn).
      case "ema":
      // Drawn from live feeds the delayed snapshot doesn't carry.
      case "ribbons":
      case "king":
      case "pin":
      case "barTimer":
        return live ? undefined : LIVE_ONLY;
      case "centroids":
        return !live ? LIVE_ONLY : timeframe === "1day" ? "1M to 1H bars only" : undefined;
      case "expectedRange":
        // Built from VIX / VXN, which price the index, not a single stock.
        return !live ? LIVE_ONLY : volIndexPricesSymbol(symbol) ? undefined : "Not drawn on single stocks";
      case "sessionLevels":
        return !live ? LIVE_ONLY : sessionLevelsSupported ? undefined : "ETFs and stocks only";
      default:
        return undefined;
    }
  };
  // A layer's own settings, shown under its switch while it is on.
  const layerSettings: Partial<Record<ChartOverlayKey, ReactNode>> = {
    // Panelled, the rail's views ride the panel instead (railControlsTarget).
    rail: railOn && !inPanel ? railViewControls : null,
    ribbons: <RibbonOpacityControl value={ribbonOpacity} onChange={setRibbonOpacity} />,
    ema: <EmaLinesControl lines={emaLines} onChange={setEmaLines} />,
    expectedRange: (
      <div className="zg-gc-seg" role="tablist" aria-label="Expected range horizon">
        {([
          ["daily", "Daily"],
          ["weekly", "Weekly"],
          ["monthly", "Monthly"],
        ] as Array<[HorizonKey, string]>).map(([h, lbl]) => (
          <button key={h} type="button" className="zg-gc-seg-btn" data-active={erHorizon === h} onClick={() => setErHorizon(h)} aria-pressed={erHorizon === h}>
            {lbl}
          </button>
        ))}
      </div>
    ),
    volume: (
      <div className="zg-gc-seg" role="tablist" aria-label="Volume pane">
        {(["updown", "net"] as VolumeMode[]).map((m) => (
          <button
            key={m}
            type="button"
            className="zg-gc-seg-btn"
            data-active={m === volumeMode}
            onClick={() => setVolumeMode(m)}
            aria-pressed={m === volumeMode}
            title={
              m === "updown"
                ? "Uptick volume (green) stacked over downtick volume (red), one column per bar."
                : "Running total of uptick minus downtick volume for the current session only - it starts at zero on the session's opening bar, and earlier sessions read flat zero. Above zero (green) buyers have led the tape; below it (red) sellers have."
            }
          >
            {VOLUME_MODE_LABELS[m]}
          </button>
        ))}
      </div>
    ),
  };
  // Every layer this surface offers, in panel order. The inline rail's switch
  // only where the chart draws its own rail (the Terminal panels it; a side
  // column takes its place); one switch per gamma level where the surface
  // splits them.
  const layerDefs: LayerDef[] = [
    ...(splitGammaLevels ? SPLIT_LEVEL_LAYERS : LAYER_ROWS.filter((d) => d.key === "levels")),
    ...LAYER_ROWS.filter((d) => d.group === "levels" && d.key !== "levels"),
    ...(!hideRail && !sideColumn ? [RAIL_LAYER] : []),
    ...LAYER_ROWS.filter((d) => d.group === "structure" || d.group === "studies"),
    VOLUME_LAYER,
    ...LAYER_ROWS.filter((d) => d.group === "chart"),
  ].filter((d) => !isForcedOff(d.key));
  const layerRow = (d: LayerDef): LayerPanelRow => {
    const unavailable = layerUnavailable(d.key);
    return {
      key: d.key,
      label: d.label,
      hint: d.hint,
      color: d.color,
      on: !unavailable && overlays[d.key],
      unavailable,
      onToggle: () => setOverlays((o) => ({ ...o, [d.key]: !o[d.key] })),
      settings: layerSettings[d.key],
    };
  };
  const layerGroups: LayerPanelGroup[] = (["levels", "structure", "studies", "chart"] as const)
    .map((g) => ({
      key: g,
      title: LAYER_GROUP_TITLES[g],
      rows: layerDefs.filter((d) => d.group === g).map(layerRow),
    }))
    .filter((g) => g.rows.length > 0);
  const activeLayerCount = layerGroups.reduce((n, g) => n + g.rows.filter((r) => r.on).length, 0);
  // Quick looks: one click to a whole set. Each names the layers it turns on;
  // every other layer the panel offers goes off.
  const levelKeys: ChartOverlayKey[] = splitGammaLevels ? ["flipLine", "callWallLine", "putWallLine"] : ["levels"];
  const quickLooks: Array<{ id: string; label: string; title: string; keys: ChartOverlayKey[] }> = [
    { id: "minimal", label: "Minimal", title: "Just the gamma levels and the volume pane", keys: [...levelKeys, "volume"] },
    { id: "levels", label: "Levels", title: "Every key level, nothing behind the candles", keys: [...levelKeys, "maxPain", "king", "pin", "vwap", "volume"] },
    { id: "gamma", label: "Gamma", title: "The gamma levels with the ribbons, the regime shading and the rail", keys: [...levelKeys, "king", "ribbons", "regime", "rail", "volume"] },
    { id: "all", label: "All", title: "Every layer this chart can draw here", keys: layerDefs.map((d) => d.key) },
  ];
  const layerPresets: LayerPanelPreset[] = quickLooks.map((look) => ({
    id: look.id,
    label: look.label,
    title: look.title,
    active: layerGroups.every((g) => g.rows.every((r) => !!r.unavailable || r.on === look.keys.includes(r.key as ChartOverlayKey))),
    apply: () =>
      setOverlays((o) => {
        const next = { ...o };
        for (const d of layerDefs) next[d.key] = look.keys.includes(d.key);
        return { ...next, ...forcedOff };
      }),
  }));
  // Back to this surface's defaults: the layers and the settings that live in
  // the panel (not the price style, which is the toolbar's).
  const resetLayers = () => {
    setOverlays({ ...DEFAULT_OVERLAYS, ...overlayDefaults, ...forcedOff });
    setRibbonOpacity(RIBBON_OPACITY_DEFAULT);
    setEmaLines(EMA_DEFAULT_LINES.map((l) => ({ ...l })));
    setErHorizon("daily");
    setVolumeMode("updown");
    setRailMode("silhouette");
    setRailLabels(false);
  };
  // Four columns where the card is wide enough, with the gamma-structure
  // column wider when it carries the rail's four views; two, then one, below.
  const cardW = box?.w ?? 0;
  const layerColumns =
    cardW >= 880
      ? layerGroups.map((g) => `minmax(0, ${g.key === "structure" && layerDefs.some((d) => d.key === "rail") ? 1.35 : g.key === "chart" ? 0.85 : 1}fr)`).join(" ")
      : cardW >= 520
        ? "repeat(2, minmax(0, 1fr))"
        : "minmax(0, 1fr)";
  const layersToggle = (
    <button
      ref={setLayersButton}
      type="button"
      className="zg-gc-tb"
      data-open={layersOpen}
      aria-expanded={layersOpen}
      aria-controls={layersOpen ? layersPanelId : undefined}
      onClick={() => setLayersOpen((v) => !v)}
      title="Choose what the chart draws"
    >
      <SlidersHorizontal size={14} aria-hidden />
      Layers
      <span className="zg-gc-count">{activeLayerCount}</span>
      <ChevronDown size={13} aria-hidden className="zg-gc-tb-caret" />
    </button>
  );
  const layersPanel = layersOpen ? (
    <ChartLayersPanel
      id={layersPanelId}
      groups={layerGroups}
      presets={layerPresets}
      onReset={resetLayers}
      onClose={closeLayers}
      anchor={layersButton}
      maxHeight={layersMaxH}
      columns={layerColumns}
      narrow={cardW < 520}
    />
  ) : null;

  // The expiration filter — live only (the delayed snapshot lacks the
  // per-expiry split and can't refetch). It scopes the levels, the regime,
  // the ribbons and the rail alike, so it stays on the toolbar.
  const expiryControl = live ? (
    <>
      <ExpirationMultiSelect
        options={availableExpiries}
        selected={effectiveRailExpiries}
        onChange={setRailExpiries}
        label="Expiry"
        variant="toolbar"
        disabled={availableExpiries.length === 0}
        zeroDte={railZeroDte}
      />
      {/* A 0DTE pick with no same-day expiry resolves to nothing, and
          nothing means All — so the levels below are whole-chain while
          the control still says 0DTE. Say it out loud, next to the
          control that caused it and again on the chart itself. */}
      {railZeroDte.widenedToAll && (
        <span
          className="zg-chip"
          style={{ ["--chip-color" as string]: "var(--color-warning)" }}
          title="No same-day expiration in this chain today (weekend, holiday, or no 0DTE contract). The levels and rail are aggregated across ALL expirations, not today's book."
        >
          No 0DTE today · showing all expiries
        </span>
      )}
    </>
  ) : null;
  const viewActions = (
    <>
      {isCustomView && (
        <button
          type="button"
          className="zg-gc-tb"
          data-tone="accent"
          onClick={resetView}
          title="Reset zoom & pan to the live view, and let the price scale fit itself again"
        >
          ⟲ Reset
        </button>
      )}
      <button
        type="button"
        className={exportState === "idle" ? "zg-gc-tb zg-gc-tb--icon" : "zg-gc-tb"}
        data-tone={exportState === "error" ? "danger" : undefined}
        onClick={downloadPng}
        disabled={exportState === "working"}
        title="Save this chart as a PNG image"
        aria-label="Save this chart as a PNG image"
      >
        <Camera size={15} aria-hidden />
        {exportState === "error" ? "Failed" : exportState === "working" ? "Saving…" : null}
      </button>
      {canFullscreen && (
        <button
          type="button"
          className="zg-gc-tb zg-gc-tb--icon"
          data-open={fsActive}
          onClick={toggleFullscreen}
          aria-pressed={fsActive}
          aria-label={fsActive ? "Exit full screen" : "Full screen"}
          title={fsActive ? "Exit full screen (Esc)" : "Full screen: the chart takes the whole window. Esc to exit."}
        >
          {fsActive ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
        </button>
      )}
    </>
  );

  return (
    <>
    {restingSlot}
    <div
      ref={setRootNode}
      className={`zg-feature-shell zg-gc-rise ${className}`}
      // Full screen: a column the height of the window, the chart body taking
      // what the toolbar and footer rows leave. Scrolls only if a very short
      // window cannot hold the rows and the board's minimum together.
      style={fsActive ? { ...FULLSCREEN_LAYER_STYLE, display: "flex", flexDirection: "column", overflowX: "hidden", overflowY: "auto" } : { overflow: "hidden" }}
    >
      {/* ── Header ─────────────────────────────────────────────────────── */}
      {/* Positioned: the Layers panel hangs from its bottom edge. */}
      <div
        ref={headerRef}
        className="relative flex flex-col gap-4 p-4 sm:p-5"
        style={{ borderBottom: "1px solid var(--border-default)", background: "var(--bg-subtle)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Symbol + live price */}
          <div className="flex items-end gap-4">
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="zg-eyebrow" style={{ color: "var(--color-brand-primary)" }}>
                  ZeroGEX Gamma Chart
                </span>
                {/* The pointer-interaction hint lives here rather than in the
                    controls row below: as a line of text there it was wide
                    enough to wrap the row onto a second line the moment the
                    expiry filter grew (an "All" pill becoming a date), which
                    pushed the chart down and knocked a split board's two halves
                    out of alignment. */}
                <TooltipWrapper
                  text={
                    touchUi
                      ? "Drag the chart sideways to pan through time and pinch to zoom. Tap anywhere\u00a0- or press and hold, then slide\u00a0- to put down a crosshair and read dealer gamma at that price; tap again to clear it. The Time and Price steppers under the chart give finer control. Once you pan or zoom, the price scale stays where you put it; Reset snaps back to the live view and lets it fit itself again."
                      : "Drag to pan, Ctrl + scroll (Cmd + scroll on a Mac) to zoom time, Shift + scroll or scroll over the price scale to zoom price, and hover anywhere on the chart to read dealer gamma at that price. A plain scroll moves the page, not the chart. Use the Time and Price steppers at the bottom-right for finer control. Once you zoom or pan, the price scale stays where you put it; Reset (or a double-click) snaps back to the live view and lets it fit itself again."
                  }
                />
                {sessionBadge && (
                  <span className="zg-chip" style={{ ["--chip-color" as string]: sessionBadge.color }}>
                    {sessionBadge.label}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mt-1">
                {/* The title is the symbol switcher when the symbol can be
                    switched: live, on a surface that doesn't pin it. */}
                {live && !hideSymbolPicker ? (
                  <ChartSymbolMenu value={symbol as UnderlyingSymbol} onChange={(s) => setSymbol(s)} fontSize={compact ? 25 : 30} />
                ) : (
                  <span style={{ fontFamily: "var(--font-display)", fontSize: compact ? 25 : 30, fontWeight: 700, letterSpacing: "-0.02em", color: "var(--text-primary)", lineHeight: 1 }}>
                    {symbol}
                  </span>
                )}
                <span style={{ fontFamily: "var(--font-mono)", fontSize: compact ? 24 : 28, fontWeight: 600, color: "var(--text-primary)", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                  {headlinePrice != null ? fmtPrice(headlinePrice) : "--"}
                </span>
                {!rewindActive && futuresTicker && (
                  <FuturesContractBadge
                    contract={contractCode}
                    expiry={contractExpiry}
                    note={contractRollNote}
                    fallbackTitle={`Outside the cash session\u00a0- showing ${futuresTicker} futures for ${symbol}`}
                    style={FUTURES_CHIP_STYLE}
                  >
                    ◆ {futuresTicker} FUT
                  </FuturesContractBadge>
                )}
                {!rewindActive && !futuresTicker && (
                  <FuturesContractBadge
                    contract={contractCode}
                    expiry={contractExpiry}
                    note={contractRollNote}
                    style={FUTURES_CHIP_STYLE}
                  />
                )}
                {/* Every level drawn on an ES / NQ chart is the SPX / NDX level
                    carried across at fair value; the chip says so. Nothing for
                    a cash symbol, including SPX showing ES candles overnight. */}
                <FuturesLevelsChip symbol={symbol} style={{ alignSelf: "center" }} />
                {!rewindActive && headline.change != null && (
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 15,
                      fontWeight: 600,
                      color: headline.isPositive ? "var(--color-bull)" : "var(--color-bear)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {headline.isPositive ? "+" : ""}
                    {headline.change.toFixed(2)}
                    {headline.changePercent != null && ` (${headline.isPositive ? "+" : ""}${headline.changePercent.toFixed(2)}%)`}
                  </span>
                )}
                {rewindActive && rewindTime != null && (
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 13, fontWeight: 600, color: "var(--color-accent-hot)", fontVariantNumeric: "tabular-nums" }}>
                    {new Date(rewindTime).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET
                  </span>
                )}
              </div>
              {/* ETF pre-market / after-hours: the live extended-hours price and
                  its change vs the MOST-RECENT cash close, on a second line
                  under the regular quote (mirrors the header row-2). */}
              {!rewindActive && showExtendedRow && extRow.price != null && extRow.change != null && extRow.changePercent != null && (
                <div
                  className="flex items-center gap-1.5 mt-1"
                  title={`${session === "pre-market" ? "Pre-market" : "After-hours"} price vs most-recent cash close`}
                >
                  {extIcon === "moon"
                    ? <Moon size={11} style={{ color: "var(--text-secondary)" }} />
                    : <Sun size={11} style={{ color: "var(--text-secondary)" }} />}
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 13, fontWeight: 600, color: "var(--text-primary)", opacity: 0.85, fontVariantNumeric: "tabular-nums" }}>
                    {fmtPrice(extRow.price)}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 13, fontWeight: 600, color: extRow.isPositive ? "var(--color-bull)" : "var(--color-bear)", fontVariantNumeric: "tabular-nums" }}>
                    {extRow.isPositive ? "+" : ""}{extRow.change.toFixed(2)} ({extRow.isPositive ? "+" : ""}{extRow.changePercent.toFixed(2)}%)
                  </span>
                </div>
              )}
              {/* Freshness line (to the second, ET). Live shows the realtime
                  instant the last tick landed; delayed shows the frozen "as of".
                  Shown in both modes so freshness is never ambiguous; hidden
                  during rewind, which prints its own scrub time above. */}
              {!rewindActive && freshnessLabel && (
                <span
                  className="mt-1 flex items-center gap-1.5"
                  style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}
                >
                  {liveSessionActive && (
                    <span
                      className="zg-gc-dot"
                      style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--color-bull)", flex: "0 0 auto" }}
                      aria-hidden
                    />
                  )}
                  {freshnessLabel}
                </span>
              )}
            </div>
          </div>

          {/* Regime chip */}
          <div className="flex items-center gap-2">
            <div
              className="flex flex-col items-end px-3 py-1.5"
              style={{
                border: `1px solid ${regimeUnknown ? "var(--border-default)" : longGammaNow ? "var(--color-bull)" : "var(--color-bear)"}`,
                borderRadius: "var(--radius-control)",
                background: regimeUnknown
                  ? "transparent"
                  : `color-mix(in srgb, ${longGammaNow ? "var(--color-bull)" : "var(--color-bear)"} 10%, transparent)`,
              }}
            >
              <span className="zg-eyebrow" style={{ color: "var(--text-muted)", fontSize: 9 }}>
                Dealer Gamma @ Spot{chipScope ? ` · ${chipScope}` : ""}
              </span>
              <div className="flex items-center gap-1.5">
                <Activity size={13} style={{ color: regimeUnknown ? "var(--text-muted)" : longGammaNow ? "var(--color-bull)" : "var(--color-bear)" }} />
                <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 13, letterSpacing: "0.04em", color: regimeUnknown ? "var(--text-secondary)" : longGammaNow ? "var(--color-bull)" : "var(--color-bear)" }}>
                  {regimeUnknown ? "—" : longGammaNow ? "LONG Γ" : "SHORT Γ"}
                </span>
                {netGexAtSpot != null && (
                  <span
                    style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}
                    title={chipScope ? "Net GEX of the selected expirations at spot: their cumulative dealer-gamma curve (the one whose zero crossing is their flip, when they have one) read at the current price." : undefined}
                  >
                    {fmtGex(netGexAtSpot)}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Controls. One row on the desktop board: timeframe, price style,
            Layers and Expiry, with Reset / Save / Full screen pushed right.
            The compact canvas splits the same controls over two rows. Neither
            changes shape when a layer is switched: everything the chart can
            draw, and each layer's own settings, are in the Layers panel. */}
        {compact ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {timeframeControl}
              {styleControl}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {layersToggle}
              {expiryControl}
              <div className="ml-auto flex items-center gap-2 self-stretch">{viewActions}</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {timeframeControl}
            {styleControl}
            {layersToggle}
            {expiryControl}
            <div className="ml-auto flex items-center gap-2 self-stretch">{viewActions}</div>
          </div>
        )}
        {layersPanel}
      </div>

      {/* ── Prior-day / pre-market row (desktop) ── A strip of its own above
          the tape rather than beside the OHLC readout in the board's top band:
          at the widths the dashboards give this card (under ~1050px) the two
          don't fit side by side, and wrapped under the readout the row covered
          the tape's top edge, level chips included. The compact canvas
          carries it as a second line of its OHLC strip instead. */}
      {!compact && sessionLevels.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-1.5"
          style={{ fontFamily: "var(--font-mono)", fontSize: 11, background: "var(--bg-card)", borderBottom: "1px solid var(--border-subtle)" }}
        >
          {sessionLevelItems}
          {sessionLinesToggle}
        </div>
      )}

      {/* ── Chart body ─────────────────────────────────────────────────── */}
      <div
        ref={setBodyNode}
        className="relative"
        // Full screen: the window's share of the height, never less than the
        // shortest board this canvas draws (plus its strip), so the board is
        // never clipped; a window too short for that scrolls the layer.
        style={
          fsActive
            ? { background: "var(--bg-card)", flex: "1 1 0%", minHeight: (compact && box ? compactCanvas(box.w, box.landscape).VH : FULLSCREEN_MIN_VH) + stripH, overflow: "hidden" }
            : { background: "var(--bg-card)" }
        }
      >
          {compact && (
            <div
              className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-3 pt-2 pb-1"
              style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontVariantNumeric: "tabular-nums", borderBottom: "1px solid var(--border-subtle)" }}
            >
              <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{symbol}</span>
              <span style={{ color: "var(--text-muted)" }}>{ALL_TIMEFRAMES.find((t) => t.value === timeframe)?.label}</span>
              {(["O", activeBar.open, "H", activeBar.high, "L", activeBar.low, "C", activeBar.close] as const).map((v, i) =>
                typeof v === "string" ? (
                  <span key={`ck-${i}`} style={{ color: "var(--text-muted)", marginRight: -6 }}>{v}</span>
                ) : (
                  <span key={`cv-${i}`} style={{ fontWeight: 600, color: activeBar.close >= activePrevClose ? "var(--color-bull)" : "var(--color-bear)" }}>
                    {fmtPrice(v)}
                  </span>
                ),
              )}
              {/* Its own line under the OHLC: mixed into the same wrap, a
                  level would land between a candle's numbers. */}
              {sessionLevels.length > 0 && (
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5" style={{ flexBasis: "100%" }}>
                  {sessionLevelItems}
                  {sessionLinesToggle}
                </span>
              )}
            </div>
          )}
          {/* The wrapper is exactly the SVG's box (block SVG, width 100%, fixed
              aspect ratio), so an HTML element placed in percentages of it
              lands on a viewBox coordinate at any width — the one overlay that
              has to track a point INSIDE the plot rather than a corner of the
              card. */}
          <div ref={svgWrapRef} className="relative">
          <svg
            ref={svgRef}
            width="100%"
            viewBox={`0 0 ${VW} ${VH}`}
            preserveAspectRatio="xMinYMin meet"
            style={{
              aspectRatio: `${VW} / ${VH}`,
              display: "block",
              width: "100%",
              cursor: axisZoomActive || overAxis ? "ns-resize" : dragging ? "grabbing" : "crosshair",
              userSelect: "none",
              WebkitUserSelect: "none",
              // A finger's vertical swipe scrolls the page; horizontal drags and
              // pinches are the chart's own (see the touch handlers). Desktop
              // mouse zoom/pan is unaffected by touch-action.
              touchAction: "pan-y",
              WebkitTouchCallout: "none",
            }}
            className="zg-gc-canvas"
            data-measured={box ? "true" : undefined}
            onMouseMove={handlePointerMove}
            onMouseDown={handlePointerDown}
            onMouseUp={endDrag}
            onMouseLeave={handlePointerLeave}
            onPointerDown={handleTouchDown}
            onPointerMove={handleTouchMove}
            onPointerUp={handleTouchEnd}
            onPointerCancel={handleTouchEnd}
            onContextMenu={(e) => {
              // A long press is the crosshair here, not the browser's menu.
              if (touchRef.current) e.preventDefault();
            }}
            onDoubleClick={resetView}
          >
            <defs>
              <linearGradient id={AREA_GRADIENT_ID} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={seriesColor} stopOpacity={0.32} />
                <stop offset="100%" stopColor={seriesColor} stopOpacity={0} />
              </linearGradient>
              <linearGradient id={RAIL_POS_GRADIENT_ID} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="var(--color-bull)" stopOpacity={0.12} />
                <stop offset="100%" stopColor="var(--color-bull)" stopOpacity={0.55} />
              </linearGradient>
              <linearGradient id={RAIL_NEG_GRADIENT_ID} x1="1" y1="0" x2="0" y2="0">
                <stop offset="0%" stopColor="var(--color-bear)" stopOpacity={0.12} />
                <stop offset="100%" stopColor="var(--color-bear)" stopOpacity={0.55} />
              </linearGradient>
              {/* Bloom for the neon ribbons: one blur over the whole glow group,
                  so a session of orbs costs a single filter pass. The region
                  is padded past the group's box so the blur is not clipped. */}
              <filter id={RIBBON_GLOW_ID} x="-5%" y="-15%" width="110%" height="130%" colorInterpolationFilters="sRGB">
                <feGaussianBlur stdDeviation={RIBBON_GLOW_BLUR} />
              </filter>
              <clipPath id={PLOT_CLIP_ID}>
                <rect x={PLOT_LEFT} y={PAD_TOP} width={plotRight - PLOT_LEFT} height={PRICE_BOTTOM - PAD_TOP} />
              </clipPath>
            </defs>

            {/* Regime zones — the band containing spot matches the "Dealer
                Gamma @ Spot" badge (aboveBandIsLong), so the shading never
                contradicts the badge on a lumpy / non-monotonic book. Drawn
                whenever a flip is known, including when the flip itself is off
                the visible scale: then the split (regimeSplitY) sits on an edge
                and the one on-screen band tints the whole plot. */}
            {overlays.regime && !regimeUnknown && regimeSplitY != null && (
              <g>
                <rect x={PLOT_LEFT} y={PAD_TOP} width={plotRight - PLOT_LEFT} height={Math.max(0, regimeSplitY - PAD_TOP)} fill={`color-mix(in srgb, ${aboveBandIsLong ? "var(--color-bull)" : "var(--color-bear)"} 7%, transparent)`} />
                <rect x={PLOT_LEFT} y={regimeSplitY} width={plotRight - PLOT_LEFT} height={Math.max(0, PRICE_BOTTOM - regimeSplitY)} fill={`color-mix(in srgb, ${aboveBandIsLong ? "var(--color-bear)" : "var(--color-bull)"} 7%, transparent)`} />
                {/* The compact canvas drops the captions: its tape is too
                    short for one not to land on a wall line or a level chip,
                    and the tint plus the header's "Dealer Gamma @ Spot" chip
                    already say which band is which. */}
                {compact ? null : inDomain(flip) ? (
                  <>
                    <text x={(PLOT_LEFT + plotRight) / 2} y={PAD_TOP + 15} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={10} letterSpacing="0.16em" fill={aboveBandIsLong ? "var(--color-bull)" : "var(--color-bear)"} opacity={0.65}>
                      {aboveBandIsLong ? "LONG Γ · PINNING" : "SHORT Γ · TRENDING"}
                    </text>
                    <text x={(PLOT_LEFT + plotRight) / 2} y={PRICE_BOTTOM - 9} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={10} letterSpacing="0.16em" fill={aboveBandIsLong ? "var(--color-bear)" : "var(--color-bull)"} opacity={0.65}>
                      {aboveBandIsLong ? "SHORT Γ · TRENDING" : "LONG Γ · PINNING"}
                    </text>
                  </>
                ) : (
                  <text x={(PLOT_LEFT + plotRight) / 2} y={PAD_TOP + 15} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={10} letterSpacing="0.16em" fill={offScaleRegimeIsLong ? "var(--color-bull)" : "var(--color-bear)"} opacity={0.65}>
                    {offScaleRegimeIsLong ? "LONG Γ · PINNING REGIME" : "SHORT Γ · TRENDING REGIME"}
                  </text>
                )}
              </g>
            )}

            {/* Price grid + right axis labels */}
            {priceAxis.ticks.map((p) => {
              const y = yPrice(p);
              if (y < PAD_TOP - 0.5 || y > PRICE_BOTTOM + 0.5) return null;
              return (
                <g key={`grid-${p}`}>
                  <line x1={PLOT_LEFT} x2={plotRight} y1={y} y2={y} stroke="var(--color-grid-line)" strokeWidth={1} />
                  {/* Compact: right-aligned to the same edge as the price tags,
                      so a tag on a gridline covers its label outright instead
                      of leaving the first digits peeking out beside it. */}
                  <text
                    x={compact ? axisRight - 5 : axisColX}
                    y={y + 3.5}
                    textAnchor={compact ? "end" : "start"}
                    fontFamily="var(--font-mono)"
                    fontSize={compact ? 10.5 : 11}
                    fill="var(--text-muted)"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {fmtPrice(p)}
                  </text>
                </g>
              );
            })}

            {/* ── GEX ribbons — per-strike dealer gamma through time, behind the
                tape. One orb per bar per strike, sized by |net gamma|; warm =
                dealer long gamma, cool = short. The walls read as ribbons
                running along the session. Grouped paths, not per-orb nodes. */}
            {ribbonLayer && ribbonLayer.paths.length > 0 && (
              <g clipPath={`url(#${PLOT_CLIP_ID})`} pointerEvents="none" aria-hidden>
                {/* Bloom: the saturated hue, blurred, under everything. */}
                <g className="zg-gc-ribbon-glow" filter={`url(#${RIBBON_GLOW_ID})`}>
                  {ribbonLayer.paths.map((p) => (
                    <path
                      key={`ribbon-glow-${p.strike}-${p.positive ? "p" : "n"}-${p.tier}`}
                      d={p.d}
                      fill={p.positive ? RIBBON_POS_GLOW : RIBBON_NEG_GLOW}
                      opacity={Math.min(1, RIBBON_GLOW_OPACITY[p.tier] * ribbonOpacity)}
                    />
                  ))}
                </g>
                {/* Tube: bright body with a hot rim. */}
                {ribbonLayer.paths.map((p) => (
                  <path
                    key={`ribbon-${p.strike}-${p.positive ? "p" : "n"}-${p.tier}`}
                    d={p.d}
                    fill={p.positive ? RIBBON_POS_BODY : RIBBON_NEG_BODY}
                    stroke={p.positive ? RIBBON_POS_CORE : RIBBON_NEG_CORE}
                    strokeWidth={0.7}
                    strokeOpacity={Math.min(1, 0.5 * ribbonOpacity)}
                    opacity={Math.min(1, RIBBON_TIER_OPACITY[p.tier] * ribbonOpacity)}
                  />
                ))}
              </g>
            )}

            {/* ── Call / put centroids — where the session's option trading
                is centered. Calls green, puts red: a call-vs-put QUANTITY,
                so the instrument convention (see the walls note above). Wide
                and soft = the session so far; crisp = the last 15 minutes.
                Under the tape so the candles stay readable. */}
            {centroidLines && (
              <g clipPath={`url(#${PLOT_CLIP_ID})`} pointerEvents="none" aria-hidden fill="none" strokeLinejoin="round" strokeLinecap="round">
                <path d={centroidLines.call} stroke="var(--color-bull)" strokeWidth={3} opacity={0.4} />
                <path d={centroidLines.put} stroke="var(--color-bear)" strokeWidth={3} opacity={0.4} />
                <path d={centroidLines.callRecent} stroke="var(--color-bull)" strokeWidth={1.4} opacity={0.9} />
                <path d={centroidLines.putRecent} stroke="var(--color-bear)" strokeWidth={1.4} opacity={0.9} />
              </g>
            )}

            {!inPanel && railGroup}

            {/* A surface's own shaded bands, under the tape so the candles
                stay crisp on top of them. */}
            {(extraBands ?? []).map((b) => {
              const yHi = clamp(yPrice(Math.max(b.from, b.to)), PAD_TOP, PRICE_BOTTOM);
              const yLo = clamp(yPrice(Math.min(b.from, b.to)), PAD_TOP, PRICE_BOTTOM);
              if (!(yLo - yHi > 0)) return null;
              return <rect key={`band-${b.key}`} x={PLOT_LEFT} y={yHi} width={plotRight - PLOT_LEFT} height={yLo - yHi} fill={b.color} opacity={b.opacity} pointerEvents="none" />;
            })}

            {/* ── Price series ──────────────────────────────────────────── */}
            <g clipPath={`url(#${PLOT_CLIP_ID})`}>
              {style === "area" && <path d={areaPath} fill={`url(#${AREA_GRADIENT_ID})`} />}
              {(style === "line" || style === "area") && <path d={closePath} fill="none" stroke={seriesColor} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />}
              {style === "candles" &&
                bars.map((b, i) => {
                  const x = xForIndex(i);
                  const prevClose = i > 0 ? bars[i - 1].close : b.open;
                  const isUp = b.close >= prevClose;
                  const isHollow = b.close >= b.open;
                  const c = isUp ? "var(--color-bull)" : "var(--color-bear)";
                  const openY = yPrice(b.open);
                  const closeY = yPrice(b.close);
                  const highY = yPrice(b.high);
                  const lowY = yPrice(b.low);
                  const bodyY = Math.min(openY, closeY);
                  const bodyH = Math.max(1, Math.abs(openY - closeY));
                  return (
                    <g key={b.timestamp}>
                      {/* Wick drawn as two segments — high→body-top and
                          body-bottom→low — so it never crosses the interior of
                          a hollow (transparent) candle body. */}
                      <line x1={x} x2={x} y1={highY} y2={bodyY} stroke={c} strokeWidth={1} opacity={0.9} />
                      <line x1={x} x2={x} y1={bodyY + bodyH} y2={lowY} stroke={c} strokeWidth={1} opacity={0.9} />
                      <rect
                        x={x - candleWidth / 2}
                        y={bodyY}
                        width={candleWidth}
                        height={bodyH}
                        fill={isHollow ? "transparent" : c}
                        stroke={c}
                        strokeWidth={1.1}
                      />
                    </g>
                  );
                })}
            </g>

            {/* ── EMAs — over the candles, so a line reads across the bodies
                it runs through, and under the levels, their chips and the
                axis tags. Clipped to the plot like the tape. */}
            {emaPaths && (
              <g clipPath={`url(#${PLOT_CLIP_ID})`} pointerEvents="none" aria-hidden fill="none" strokeLinejoin="round" strokeLinecap="round">
                {emaPaths.map((p) => (
                  <path key={`ema-${p.slot}`} d={p.d} stroke={EMA_COLORS[p.slot]} strokeWidth={EMA_WIDTHS[p.slot]} />
                ))}
              </g>
            )}

            {/* ── Expected-range band: a subtle wash between the ER lines ── */}
            {overlays.expectedRange && erModel && (() => {
              const yHi = clamp(yPrice(erModel.high), PAD_TOP, PRICE_BOTTOM);
              const yLo = clamp(yPrice(erModel.low), PAD_TOP, PRICE_BOTTOM);
              const h = yLo - yHi;
              if (!(h > 0)) return null;
              return <rect x={PLOT_LEFT} y={yHi} width={plotRight - PLOT_LEFT} height={h} fill="var(--color-info)" opacity={0.06} pointerEvents="none" />;
            })()}

            {/* ── Gamma level reference lines (in-domain only) ──────────── */}
            {levelDefs.map((l) => {
              if (!l.show || l.value == null || !inDomain(l.value)) return null;
              const y = clamp(yPrice(l.value), PAD_TOP + 1, PRICE_BOTTOM - 1);
              const emphasized = confluenceKey === l.key;
              return (
                <line key={`levelline-${l.key}`} x1={PLOT_LEFT} x2={plotRight} y1={y} y2={y} stroke={l.color} strokeWidth={emphasized ? 2 : l.hollow || l.dimmed ? 1.1 : 1.3} strokeDasharray={l.dash} opacity={l.dimmed ? PIN_FAR_LINE_OPACITY : emphasized ? 1 : 0.85} />
              );
            })}

            {/* ── Level name chips, de-collided so they never overlap ──────
                 The name is painted in the level's color, which is how a
                 reader tells CALL WALL from PIN at a glance, before reading
                 the 9.5px word. It was --text-primary for a while, because the
                 raw color cleared 4.5:1 on this chip in only 105 of 192
                 palette/level combinations, down to 2.36:1; that made every
                 name the same ink, and members read them by color. levelInk
                 keeps the color where it is readable and shades it, same
                 hue, where it is not (core/levelInk). */}
            {chipPlacements.map((c) => (
              // A dimmed (far) level keeps a full-strength chip, so "PIN · FAR"
              // reads as clearly as any name, but takes the dashed border the
              // blank-flip chip uses for "present, not in play".
              <g key={`chip-${c.key}`} transform={`translate(${c.x}, ${c.y})`}>
                <rect x={0} y={-8} width={c.w} height={16} rx={2} fill="var(--bg-card)" stroke={c.color} strokeWidth={1} strokeDasharray={c.dimmed ? "2 2" : undefined} opacity={0.95} />
                <text x={6} y={3.5} fontFamily="var(--font-mono)" fontSize={9.5} letterSpacing="0.08em" fill={levelInk(c.color)} fontWeight={600}>
                  {c.label}
                </text>
              </g>
            ))}

            {/* ── Flip status chip — why there is no FLIP line (see flipChip) ──
                 The chip body carries the same copy as a native title so the
                 story is there even where the HTML "?" mark beside it is not
                 (a PNG export, a still). */}
            {flipChip && (
              <g transform={`translate(${flipChip.x}, ${flipChip.y})`} opacity={FLIP_CHIP_OPACITY}>
                <rect x={0} y={-8} width={flipChip.w} height={16} rx={2} fill="var(--bg-card)" stroke={flipChip.color} strokeWidth={1} strokeDasharray={flipChip.drawn ? undefined : "2 2"} opacity={0.95} />
                {/* Same as the level chips: a drawn (off-scale) flip names
                    itself in the flip's color, shaded to stay readable at the
                    chip's opacity, so FLIP is one color whether its line is on
                    screen or not. Unresolved stays muted on purpose, and the
                    dash carries the same state. */}
                <text x={6} y={3.5} fontFamily="var(--font-mono)" fontSize={9.5} letterSpacing="0.08em" fill={flipChip.drawn ? levelInk(flipChip.color, FLIP_CHIP_OPACITY) : "var(--text-muted)"} fontWeight={600}>
                  {flipChip.label}
                </text>
                <title>{flipChip.tooltip}</title>
              </g>
            )}

            {/* ── "NO ACTIVE PIN" (see pinChip) ── */}
            {pinChip && (
              <g transform={`translate(${pinChip.x}, ${pinChip.y})`}>
                <rect x={0} y={-8} width={pinChip.w} height={16} rx={2} fill="var(--bg-card)" stroke="var(--text-muted)" strokeWidth={1} strokeDasharray="2 2" opacity={0.95} />
                <text x={6} y={3.5} fontFamily="var(--font-mono)" fontSize={9.5} letterSpacing="0.08em" fill="var(--text-secondary)" fontWeight={600}>
                  {pinChip.label}
                </text>
                <title>{pinChip.tooltip}</title>
              </g>
            )}

            {/* ── Last-price line + live cursor (tag drawn in declutter pass) ── */}
            {(() => {
              const y = clamp(yPrice(lastPrice), PAD_TOP, PRICE_BOTTOM);
              const x = xForIndex(lastIdx);
              // The dot marks the live bar — only shown when it's on screen
              // (i.e. at the live edge, not scrolled back into history). A
              // rewind's right edge is the replayed moment's live bar, so the
              // dot rides it too.
              const showDot = atLiveEdge || rewindActive;
              // feedStale: the pinging dot asserts "this bar is trading right now".
              // On a delayed feed the tip is the newest bar we have, not the newest
              // bar that exists, so the dashed last-price line stays and the ping goes.
              // A rewind pulses too, so the replay looks the way the live chart
              // did at that moment.
              const pulse = feedIsLive || rewindActive;
              return (
                <g>
                  <line x1={PLOT_LEFT} x2={plotRight} y1={y} y2={y} stroke="var(--color-accent-hot)" strokeWidth={1} strokeDasharray="2 3" opacity={0.8} />
                  {showDot && pulse && <circle className="zg-gc-ping" cx={x} cy={y} r={4} fill="none" stroke="var(--color-accent-hot)" strokeWidth={1.5} />}
                  {showDot && <circle className={pulse ? "zg-gc-dot" : ""} cx={x} cy={y} r={3.4} fill="var(--color-accent-hot)" />}
                </g>
              );
            })()}

            {/* ── Right-axis price tags — decluttered so clustered levels stay
                 legible (last price + every visible gamma level, spread just
                 enough to never overlap, the way a pro terminal's axis does). ── */}
            {(() => {
              const raw = [
                ...levelDefs
                  .filter((l): l is typeof l & { value: number } => l.show && l.value != null)
                  .map((l) => ({
                    key: l.key,
                    y: clamp(yPrice(l.value), PAD_TOP + 1, PRICE_BOTTOM - 1),
                    value: fmtPrice(l.value),
                    bg: l.color,
                    strong: false,
                    // A dimmed (far) level's tag is outlined rather than filled,
                    // so its price never shouts from the axis either.
                    hollow: (l.hollow ?? false) || (l.dimmed ?? false),
                    arrow: (!inDomain(l.value) ? (l.value > layout.dMax ? "up" : "down") : null) as "up" | "down" | null,
                  })),
                {
                  key: "last",
                  y: clamp(yPrice(lastPrice), PAD_TOP, PRICE_BOTTOM),
                  value: fmtPrice(lastPrice),
                  bg: "var(--color-accent-hot)",
                  strong: true,
                  hollow: false,
                  arrow: null as "up" | "down" | null,
                },
              ];
              const tags = spreadTags(raw, 16, PAD_TOP + 2, PRICE_BOTTOM - 2);
              // The countdown hangs off the last-price tag's DECLUTTERED y, not
              // its raw one, so it stays glued to the tag when a clustered
              // gamma level has pushed that tag off the price line.
              const lastTagY = tags.find((t) => t.key === "last")?.yAdj ?? null;
              return (
                <>
                  {tags.map((t) => (
                    <PriceTag key={t.key} x={tagX} y={t.yAdj} value={t.value} bg={t.bg} ink={t.hollow ? "var(--text-primary)" : chipInk(t.bg)} strong={t.strong} arrow={t.arrow} hollow={t.hollow} />
                  ))}
                  {liveBarClock && lastTagY != null && (
                    <BarCountdownTag
                      x={tagX}
                      // Below the tag by default, flipped above it when the last
                      // price is riding the bottom of the range — clamping into
                      // the gutter instead would stack the two on the same row.
                      y={lastTagY + 17 <= PRICE_BOTTOM - 2 ? lastTagY + 17 : lastTagY - 17}
                      label={formatBarDuration(liveBarClock.remainingMs, "ceil")}
                      progress={liveBarClock.progress}
                    />
                  )}
                </>
              );
            })()}

            {/* ── Volume pane ───────────────────────────────────────────── */}
            {overlays.volume && (
            <g>
              <text x={PLOT_LEFT + 4} y={VOL_TOP + 11} fontFamily="var(--font-mono)" fontSize={9.5} letterSpacing="0.12em" fill="var(--text-muted)">
                VOLUME
                {/* The pane names its own view, so a PNG export of the
                    cumulative reading can't be mistaken for the columns. */}
                {netVolume && <tspan>{"  ·  NET CUMULATIVE"}</tspan>}
                {netVolume && (
                  <tspan dx={10} fill={netVolume.last >= 0 ? "var(--color-bull)" : "var(--color-bear)"}>
                    {fmtVolSigned(netVolume.last)}
                  </tspan>
                )}
                {symbolIsIndex && <tspan fill="var(--color-warning)">{"   ·  PROXY (EST.)"}</tspan>}
                {symbolIsIndex && (
                  <title>{`${symbol} is a cash index\u00a0- it doesn't trade, so this volume is a derived proxy, not native index volume.`}</title>
                )}
              </text>
              {netVolume ? (
                <>
                  {/* Zero line first: the area is measured off it, so it reads
                      as the axis the fills hang from rather than a gridline. */}
                  <line x1={PLOT_LEFT} x2={plotRight} y1={netVolume.scale.zeroY} y2={netVolume.scale.zeroY} stroke="var(--text-muted)" strokeWidth={1} opacity={0.55} />
                  {netVolumeAreaPaths(netVolume.segments, {
                    x: xForIndex,
                    y: netVolume.scale.y,
                    zeroY: netVolume.scale.zeroY,
                    columnWidth: Math.max(1.5, candleWidth),
                  }).map((area, i) => {
                    const color = area.sign > 0 ? "var(--color-bull)" : "var(--color-bear)";
                    return (
                      <g key={`nv-${i}`}>
                        <path d={area.fill} fill={color} opacity={0.45} />
                        {area.line && <path d={area.line} fill="none" stroke={color} strokeWidth={1.25} />}
                      </g>
                    );
                  })}
                </>
              ) : (
                bars.map((b, i) => {
                  const x = xForIndex(i);
                  const w = Math.max(1.5, candleWidth);
                  const downTop = yVol(b.downVolume);
                  const upTop = yVol(b.upVolume + b.downVolume);
                  const dim = hover ? (i === activeIdx ? 1 : 0.5) : 0.72;
                  return (
                    <g key={`vol-${b.timestamp}`} opacity={dim}>
                      {b.downVolume > 0 && <rect x={x - w / 2} y={downTop} width={w} height={Math.max(0.6, VOL_BOTTOM - downTop)} fill="var(--color-bear)" />}
                      {b.upVolume > 0 && <rect x={x - w / 2} y={upTop} width={w} height={Math.max(0.6, downTop - upTop)} fill="var(--color-bull)" />}
                    </g>
                  );
                })
              )}
              <line x1={PLOT_LEFT} x2={plotRight} y1={VOL_BOTTOM} y2={VOL_BOTTOM} stroke="var(--border-default)" strokeWidth={1} />
            </g>
            )}

            {/* ── Time axis + day separators ────────────────────────────── */}
            {bars.map((b, i) => {
              if (i % timeLabelEvery !== 0) return null;
              const x = xForIndex(i);
              const label =
                timeframe === "1day"
                  ? etTradingDateLabel(b.timestamp)
                  : new Date(b.timestamp).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
              // Held inside the plot so the first and last labels are not cut
              // in half by the canvas edge (a 5-char clock label is ~32 wide).
              const half = label.length * 3.1 + 1;
              return (
                <text key={`t-${b.timestamp}`} x={clamp(x, PLOT_LEFT + half, plotRight - half)} y={TIME_AXIS_Y} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={10} fill="var(--text-muted)" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {label}
                </text>
              );
            })}
            {timeframe !== "1day" &&
              dateMarkers.map((m) => {
                if (m.index === 0) return null;
                const x = xForIndex(m.index) - xStep / 2;
                return <line key={`dm-${m.index}`} x1={x} x2={x} y1={PAD_TOP} y2={VOL_BOTTOM} stroke="var(--border-default)" strokeWidth={1} strokeDasharray="2 4" opacity={0.5} />;
              })}
            {/* ── Grouped trading-date row (below the times) ─────────────── */}
            {timeframe !== "1day" &&
              (() => {
                let lastRight = -Infinity;
                return dateGroups.map((g) => {
                  const labelW = g.label.length * 6 + 8;
                  const cx = clamp((xForIndex(g.startIdx) + xForIndex(g.endIdx)) / 2, PLOT_LEFT + labelW / 2, plotRight - labelW / 2);
                  // Skip a date that would collide with the previous one so a
                  // cluster of short day-spans doesn't overprint.
                  if (cx - labelW / 2 < lastRight + 6) return null;
                  lastRight = cx + labelW / 2;
                  return (
                    <text key={`dg-${g.startIdx}`} x={cx} y={DATE_AXIS_Y} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={9.5} fontWeight={600} letterSpacing="0.04em" fill="var(--text-secondary)">
                      {g.label}
                    </text>
                  );
                });
              })()}

            {/* ── Crosshair ─────────────────────────────────────────────── */}
            {hover && (() => {
              const crossY = clamp(yPrice(hover.price), PAD_TOP, PRICE_BOTTOM);
              return (
                <g pointerEvents="none">
                  <line x1={xForIndex(activeIdx)} x2={xForIndex(activeIdx)} y1={PAD_TOP} y2={VOL_BOTTOM} stroke="var(--text-secondary)" strokeWidth={1} strokeDasharray="3 3" opacity={0.6} />
                  <line x1={PLOT_LEFT} x2={plotRight} y1={crossY} y2={crossY} stroke="var(--text-secondary)" strokeWidth={1} strokeDasharray="3 3" opacity={0.5} />
                  <PriceTag x={tagX} y={crossY} value={fmtPrice(hover.price)} bg="var(--text-secondary)" ink={chipInk("var(--text-secondary)")} />
                </g>
              );
            })()}
            {/* A surface's own column in the rail's place, on this chart's
                price scale (see `sideColumn`). Drawn last, so the hover card
                it draws over the tape sits above the levels and their tags. */}
            {sideColumn && !hideRail && !inPanel && layout && (
              <g>
                {sideColumn({
                  left: RAIL_LEFT,
                  right: RAIL_RIGHT,
                  top: PAD_TOP,
                  bottom: PRICE_BOTTOM,
                  yPrice: layout.yPrice,
                  priceForY: layout.priceForY,
                  compact,
                })}
              </g>
            )}
          </svg>
          {/* ── Rail edge ──────────────────────────────────────────────────
               On My Dashboard (onRailWidthChange) the inline rail's left edge
               drags: left widens the strike rail, right gives the tape the
               room. Live while dragging (local state), saved once on release
               — one board save per gesture, not one per pointer move. Placed
               in percentages of the SVG's box like the "?" below, so it sits
               on the rail's edge at any card width; a sibling of the SVG so
               the chart's own pan / zoom / crosshair never see it. */}
          {onRailWidthChange && railOn && !inPanel && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Strike rail width"
              aria-valuemin={railWidthBounds(volumeCanvas).min}
              aria-valuemax={railWidthBounds(volumeCanvas).max}
              aria-valuenow={RAIL_RIGHT - RAIL_LEFT}
              tabIndex={0}
              title="Drag to resize the strike rail. Double-click to reset."
              className="zg-split-handle"
              data-active={railDragWidth !== null ? "true" : undefined}
              style={{
                left: `calc(${(railHandleX / VW) * 100}% - 6px)`,
                top: `${(PAD_TOP / VH) * 100}%`,
                height: `${((PRICE_BOTTOM - PAD_TOP) / VH) * 100}%`,
              }}
              onPointerDown={(e) => {
                const svg = svgRef.current;
                if (!svg) return;
                // Primary button only (a context menu can swallow the release).
                if (e.button !== 0 || (e.pointerType === "mouse" && e.ctrlKey)) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = svg.getBoundingClientRect();
                if (rect.width <= 0) return;
                const unitsPerPx = VW / rect.width;
                const { min, max, fallback } = railWidthBounds(volumeCanvas);
                const handleEl = e.currentTarget;
                const pointerId = e.pointerId;
                try {
                  handleEl.setPointerCapture(pointerId);
                } catch {
                  /* the window listeners still track the drag */
                }
                document.body.classList.add("zg-col-resizing");
                const start = RAIL_RIGHT - RAIL_LEFT;
                let last = start;
                // Map the rail's edge, not the pointer: keep where in the
                // handle it was grabbed, so a press without movement is a no-op.
                const grabUnits = railHandleX - (e.clientX - rect.left) * unitsPerPx;
                const edgeOffset = RAIL_LEFT - railHandleX;
                let ended = false;
                setRailDragWidth(last);
                const onMove = (ev: PointerEvent) => {
                  // Only the pointer that grabbed the edge.
                  if (ev.pointerId !== pointerId) return;
                  if (ev.buttons === 0) {
                    end();
                    return;
                  }
                  const x = (ev.clientX - rect.left) * unitsPerPx + grabUnits + edgeOffset;
                  let w = Math.round(clamp(RAIL_RIGHT - x, min, max));
                  if (Math.abs(w - fallback) <= RAIL_WIDTH_MAGNET) w = fallback;
                  if (w !== last) {
                    last = w;
                    setRailDragWidth(w);
                  }
                };
                const onUp = (ev: PointerEvent) => {
                  if (ev.pointerId === pointerId) end();
                };
                const end = () => {
                  if (ended) return;
                  ended = true;
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  window.removeEventListener("pointercancel", onUp);
                  document.body.classList.remove("zg-col-resizing");
                  try {
                    handleEl.releasePointerCapture(pointerId);
                  } catch {
                    /* nothing to release */
                  }
                  setRailDragWidth(null);
                  // Only a drag that changed the width is saved. A click, or a
                  // drag let go where it started, keeps the saved width — which
                  // this card may only be showing clamped to its own room.
                  if (last !== start) onRailWidthChange(last === fallback ? null : last);
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
                window.addEventListener("pointercancel", onUp);
              }}
              onDoubleClick={() => onRailWidthChange(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onRailWidthChange(null);
                  return;
                }
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const { min, max, fallback } = railWidthBounds(volumeCanvas);
                const step = e.key === "ArrowLeft" ? RAIL_WIDTH_KEY_STEP : -RAIL_WIDTH_KEY_STEP;
                const w = Math.round(clamp(RAIL_RIGHT - RAIL_LEFT + step, min, max));
                onRailWidthChange(w === fallback ? null : w);
              }}
            >
              <span className="zg-split-grip" aria-hidden />
            </div>
          )}
          {/* ── The "?" beside an unresolved flip chip ──────────────────────
               An SVG <title> nobody knows to hover for is indistinguishable
               from no explanation at all, which is what turns a blank flip into
               "is your feed broken?" mail. So the unresolved chip gets the same
               amber HelpCircle + TooltipWrapper the dashboard card and the Key
               Levels strip use — same mark, same color, same copy — placed
               just past the chip's right edge, on its center line. It is HTML
               rather than SVG so it reads at the UI's own 14px at any chart
               width, and so it stays out of PNG exports (a mark that promises
               a hover is noise in a still). Percentages of the wrapper map
               straight to viewBox units. A sibling of the SVG, not a child,
               so the chart's crosshair / drag-pan / double-click handlers
               never see a pointer that is on the mark. */}
          {flipChip?.explain && (
            <div
              className="absolute z-20 flex items-center"
              style={{
                left: `${((flipChip.x + flipChip.w + 4) / VW) * 100}%`,
                top: `${(flipChip.y / VH) * 100}%`,
                transform: "translateY(-50%)",
                color: "var(--color-warning)",
                lineHeight: 0,
              }}
            >
              <TooltipWrapper text={flipChip.tooltip} inlineInExpanded={false}>
                <HelpCircle size={14} strokeWidth={2.5} aria-hidden="true" />
              </TooltipWrapper>
            </div>
          )}
          </div>

        {/* ── In-plot legend (OHLC of active bar) ─────────────────────────
             Floats over the board's top-left corner on the desktop canvas; the
             compact canvas has no corner to spare, so there it is a strip of
             its own directly above the plot (see `ohlcStrip`). */}
        {!compact && (
        <div className="pointer-events-none absolute left-3 top-3 sm:left-4 sm:top-4">
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-2.5 py-1.5"
            style={{ background: "color-mix(in srgb, var(--bg-card) 82%, transparent)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-control)", backdropFilter: "blur(3px)" }}
          >
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700, color: "var(--text-primary)" }}>{symbol}</span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)" }}>{ALL_TIMEFRAMES.find((t) => t.value === timeframe)?.label}</span>
            {(["O", activeBar.open, "H", activeBar.high, "L", activeBar.low, "C", activeBar.close] as const).map((v, i) =>
              typeof v === "string" ? (
                <span key={`k-${i}`} style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)" }}>{v}</span>
              ) : (
                <span key={`v-${i}`} style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 600, color: activeBar.close >= activePrevClose ? "var(--color-bull)" : "var(--color-bear)", fontVariantNumeric: "tabular-nums" }}>
                  {fmtPrice(v)}
                </span>
              ),
            )}
          </div>
        </div>
        )}

        {/* ── Floating crosshair readout (price × gamma) ────────────────── */}
        {hover && (
          <div
            className="pointer-events-none absolute z-20"
            style={
              hover.touch
                ? // A finger covers the point it is on, so a touch readout pins
                  // to the top of the chart, in the half AWAY from the crosshair.
                  {
                    top: 8 + (compact ? 30 : 0),
                    ...(hover.px > hover.w / 2 ? { left: 8 } : { right: 8 }),
                    minWidth: 184,
                    maxWidth: "min(260px, calc(100% - 16px))",
                  }
                : {
                    left: hover.px + 16 + 210 > hover.w ? Math.max(8, hover.px - 210) : hover.px + 16,
                    top: Math.max(8, Math.min(hover.py + 14, hover.h - 172)),
                    minWidth: 196,
                  }
            }
          >
            <div style={READOUT_CARD_STYLE}>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--text-muted)", marginBottom: 5 }}>
                {timeframe === "1day"
                  ? etTradingDateLabel(activeBar.timestamp)
                  : `${new Date(activeBar.timestamp).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET`}
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5" style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
                <Row k="O" v={fmtPrice(activeBar.open)} />
                <Row k="H" v={fmtPrice(activeBar.high)} />
                <Row k="L" v={fmtPrice(activeBar.low)} />
                <Row k="C" v={fmtPrice(activeBar.close)} color={activeBar.close >= activePrevClose ? "var(--color-bull)" : "var(--color-bear)"} />
                <Row k="Vol" v={fmtVol(activeBar.volume)} />
                {netVolume && (
                  /* Before the session opened there is no running total to
                     report — a dash, not a "+0" that reads like a measurement. */
                  activeIdx < netVolume.sessionStart ? (
                    <Row k="Net" v="—" color="var(--text-muted)" />
                  ) : (
                    <Row
                      k="Net"
                      v={fmtVolSigned(netVolume.values[activeIdx] ?? 0)}
                      color={(netVolume.values[activeIdx] ?? 0) >= 0 ? "var(--color-bull)" : "var(--color-bear)"}
                    />
                  )
                )}
              </div>
              {liveBarClock && activeBar.timestamp === liveBarTimestamp && (
                <div style={{ marginTop: 6 }}>
                  <div
                    className="flex items-center justify-between gap-2"
                    style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}
                  >
                    <span style={{ color: "var(--text-muted)" }}>{formatBarDuration(liveBarClock.elapsedMs)} elapsed</span>
                    <span style={{ color: "var(--color-accent-hot)", fontWeight: 600 }}>
                      {formatBarDuration(liveBarClock.remainingMs, "ceil")} left
                    </span>
                  </div>
                  <div style={{ height: 2, borderRadius: 1, marginTop: 3, background: "color-mix(in srgb, var(--color-accent-hot) 20%, transparent)" }}>
                    <div
                      style={{
                        height: 2,
                        borderRadius: 1,
                        width: `${Math.round(liveBarClock.progress * 100)}%`,
                        background: "var(--color-accent-hot)",
                      }}
                    />
                  </div>
                </div>
              )}
              <div style={{ height: 1, background: "var(--border-subtle)", margin: "7px 0" }} />
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", color: "var(--color-brand-primary)", marginBottom: 4 }}>{gammaReadoutTitle(hover.price)}</div>
              {hoverGex != null ? (
                <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>
                  <span style={{ color: "var(--text-secondary)" }}>{gammaReadoutLabel}</span>
                  <span style={{ fontWeight: 600, color: hoverGex >= 0 ? "var(--color-bull)" : "var(--color-bear)" }}>{fmtGex(hoverGex)}</span>
                </div>
              ) : (
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)" }}>No gamma data</div>
              )}
              {hoverGex != null && profileIsStrikeDensity && (
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: 2, color: "var(--text-muted)" }}>Not the regime &middot; see the shaded band</div>
              )}
              {hoverGex != null && !profileIsStrikeDensity && (
                <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: 2 }}>
                  <span style={{ color: "var(--text-secondary)" }}>Regime</span>
                  <span style={{ fontWeight: 600, color: hoverGex >= 0 ? "var(--color-bull)" : "var(--color-bear)" }}>{hoverGex >= 0 ? "Long Γ" : "Short Γ"}</span>
                </div>
              )}
              {nearestLevel && (
                <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: 2 }}>
                  <span style={{ color: "var(--text-secondary)" }}>{nearestLevel.label}</span>
                  <span style={{ fontWeight: 600, color: nearestLevel.color }}>
                    {nearestLevel.dist <= 0 ? "at" : `${fmtPrice(nearestLevel.dist)} away`}
                  </span>
                </div>
              )}
              {hoverCentroid && (
                <>
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "7px 0" }} />
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", color: "var(--color-brand-primary)", marginBottom: 4 }}>CENTROIDS · 15 MIN / DAY</div>
                  <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
                    <span style={{ color: "var(--text-secondary)" }}>Calls</span>
                    <span style={{ fontWeight: 600, color: "var(--color-bull)" }}>
                      {hoverCentroid.callRecent != null ? fmtPrice(hoverCentroid.callRecent) : "—"} / {hoverCentroid.call != null ? fmtPrice(hoverCentroid.call) : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                    <span style={{ color: "var(--text-secondary)" }}>Puts</span>
                    <span style={{ fontWeight: 600, color: "var(--color-bear)" }}>
                      {hoverCentroid.putRecent != null ? fmtPrice(hoverCentroid.putRecent) : "—"} / {hoverCentroid.put != null ? fmtPrice(hoverCentroid.put) : "—"}
                    </span>
                  </div>
                </>
              )}
              {hoverEma && (
                <>
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "7px 0" }} />
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", color: "var(--color-brand-primary)", marginBottom: 4 }}>EMA</div>
                  {hoverEma.map((e, i) => (
                    <div key={e.slot} className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: i === 0 ? 0 : 2, fontVariantNumeric: "tabular-nums" }}>
                      <span style={{ color: "var(--text-secondary)" }}>EMA {e.length}</span>
                      <span style={{ fontWeight: 600, color: e.value != null ? levelInk(EMA_COLORS[e.slot]) : "var(--text-muted)" }}>
                        {e.value != null ? fmtPrice(e.value) : "—"}
                      </span>
                    </div>
                  ))}
                </>
              )}
              {hoverRibbon && (
                <>
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "7px 0" }} />
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em", color: hoverRibbon.net >= 0 ? RIBBON_POS_GLOW : RIBBON_NEG_GLOW, marginBottom: 4 }}>
                    RIBBON · {fmtPrice(hoverRibbon.strike)} STRIKE
                  </div>
                  <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>
                    <span style={{ color: "var(--text-secondary)" }}>Net dealer &#915;</span>
                    <span style={{ fontWeight: 600, color: hoverRibbon.net >= 0 ? RIBBON_POS_GLOW : RIBBON_NEG_GLOW }}>{fmtGex(hoverRibbon.net)}</span>
                  </div>
                  <div className="flex items-center justify-between" style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: 2 }}>
                    <span style={{ color: "var(--text-secondary)" }}>{hoverRibbon.net >= 0 ? "Long Γ · magnet / brake" : "Short Γ · accelerant"}</span>
                    <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                      {hoverRibbon.drawn ? `${hoverRibbon.tier} · ${Math.round(hoverRibbon.norm * 100)}%` : "under floor"}
                    </span>
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, color: "var(--text-muted)", marginTop: 3 }}>
                    share of the heaviest strike on screen
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ── On-screen controls: jump-to-latest + zoom (time + price) ────
             On the compact canvas the steppers leave the plot (they sat on the
             newest volume bars) for the strip under the chart; only the
             jump-to-latest button stays, over the bottom of the price pane. */}
        <div
          className="absolute z-20 flex flex-col items-end gap-1.5"
          style={compact ? { right: 8, top: `${(PRICE_BOTTOM / VH) * 100}%`, transform: "translateY(-100%)", marginTop: -6 } : { right: 12, bottom: 12 }}
        >
          {!atLiveEdge && (
            <button
              type="button"
              onClick={() => {
                if (rewindActive) {
                  exitRewind();
                } else {
                  setView((v) => ({ ...v, offset: 0 }));
                  setHover(null);
                  keepLatestInHeldWindow();
                }
              }}
              title={rewindActive ? "Return to live" : "Jump to the latest bar"}
              aria-label={rewindActive ? "Return to live" : "Jump to the latest bar"}
              style={{
                display: "grid",
                placeItems: "center",
                width: 30,
                height: 30,
                borderRadius: 999,
                border: "1px solid var(--color-accent-hot)",
                color: "var(--color-accent-hot)",
                background: "color-mix(in srgb, var(--color-accent-hot) 14%, transparent)",
                backdropFilter: "blur(3px)",
                cursor: "pointer",
              }}
            >
              <ChevronsRight size={17} />
            </button>
          )}
          {!compact && (
            <>
              <ZoomCluster label="Time" onIn={() => zoomTimeCentered(1 / ZOOM_FACTOR)} onOut={() => zoomTimeCentered(ZOOM_FACTOR)} hint="Ctrl + scroll" />
              <ZoomCluster label="Price" onIn={() => zoomPrice(1 / ZOOM_FACTOR)} onOut={() => zoomPrice(ZOOM_FACTOR)} hint="Shift + scroll" />
            </>
          )}
        </div>
      </div>

      {/* Compact: the gesture key and the zoom steppers, under the plot. */}
      {compact && (
        <div
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2"
          style={{ borderTop: "1px solid var(--border-subtle)", background: "var(--bg-card)" }}
        >
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.04em", color: "var(--text-muted)" }}>
            {touchUi
              ? "Drag to pan · pinch to zoom · tap or hold for the crosshair"
              : "Drag to pan · Ctrl + scroll to zoom · hover for the crosshair"}
          </span>
          <div className="flex items-center gap-1.5 ml-auto">
            <ZoomCluster large label="Time" onIn={() => zoomTimeCentered(1 / ZOOM_FACTOR)} onOut={() => zoomTimeCentered(ZOOM_FACTOR)} />
            <ZoomCluster large label="Price" onIn={() => zoomPrice(1 / ZOOM_FACTOR)} onOut={() => zoomPrice(ZOOM_FACTOR)} />
          </div>
        </div>
      )}

      {/* ── Rewind / session-replay bar (live mode only) ─────────────────── */}
      {live && (
        <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2" style={{ borderTop: "1px solid var(--border-default)", background: "var(--bg-subtle)" }}>
          {!rewindActive ? (
            // The blurb that used to sit beside this button is now the button's
            // own hover tooltip — it explained the control, so it belongs on it.
            <button
              type="button"
              onClick={enterRewind}
              title="Replay how price & dealer gamma moved through the session"
              className="zg-gc-pill"
              style={{ ["--pill-color" as string]: "var(--color-accent-hot)" }}
            >
              <Rewind size={13} /> Rewind
            </button>
          ) : (
            <>
              <button type="button" onClick={exitRewind} className="zg-gc-pill" data-active style={{ ["--pill-color" as string]: "var(--color-bull)" }}>
                ● Live
              </button>
              <button
                type="button"
                onClick={togglePlayback}
                aria-label={playbackActive ? "Pause playback" : "Play forward"}
                title={playbackActive ? "Pause playback" : "Play forward"}
                style={{ display: "grid", placeItems: "center", width: 28, height: 26, borderRadius: "var(--radius-control)", border: "1px solid var(--border-strong)", color: "var(--text-primary)", background: "var(--bg-card)", cursor: "pointer" }}
              >
                {playbackActive ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaybackLoop((v) => !v);
                  takeOverPlayback();
                }}
                aria-label={playbackLoop ? "Disable loop" : "Enable loop"}
                aria-pressed={playbackLoop}
                title={playbackLoop ? "Loop on\u00a0- replays continuously (click to disable)" : "Loop off\u00a0- click to replay continuously"}
                style={{
                  display: "grid",
                  placeItems: "center",
                  width: 28,
                  height: 26,
                  borderRadius: "var(--radius-control)",
                  border: `1px solid ${playbackLoop ? "var(--color-accent-hot)" : "var(--border-strong)"}`,
                  color: playbackLoop ? "var(--color-accent-hot)" : "var(--text-primary)",
                  background: playbackLoop ? "color-mix(in srgb, var(--color-accent-hot) 16%, transparent)" : "var(--bg-card)",
                  cursor: "pointer",
                }}
              >
                <Repeat size={13} />
              </button>
              <div className="zg-gc-seg" aria-label="Playback speed">
                {([1, 4, 8, 16] as const).map((s) => (
                  <button key={s} type="button" className="zg-gc-seg-btn" data-active={playbackSpeed === s} onClick={() => { setPlaybackSpeed(s); takeOverPlayback(); }}>
                    {s}×
                  </button>
                ))}
              </div>
              <input
                type="range"
                min={rewindMinIdx}
                max={Math.max(rewindMinIdx, total - 1)}
                value={rewindEdgeIdx ?? Math.max(rewindMinIdx, total - 1)}
                onChange={(e) => scrubToIndex(Number(e.target.value))}
                aria-label="Rewind scrubber"
                className="flex-1"
                style={{ accentColor: "var(--color-accent-hot)", minWidth: 80 }}
              />
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-secondary)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                {rewindTime != null
                  ? `${new Date(rewindTime).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} ET`
                  : ""}
              </span>
              {rewindFloorLabel && (
                <a
                  href={`/replay/${symbol}/${etTodayDateKey()}`}
                  title={`Rewind reaches back to ${rewindFloorLabel} ET\u00a0- the strike-profile history this chart holds, which is a fixed window ending at the live tip rather than the whole session. Daily Replay carries every minute from the open.`}
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "var(--text-secondary)",
                    whiteSpace: "nowrap",
                    fontVariantNumeric: "tabular-nums",
                    textDecoration: "underline dotted",
                    textUnderlineOffset: 3,
                  }}
                >
                  back to {rewindFloorLabel} · full session
                </a>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Footer legend ─────────────────────────────────────────────────
           Left off a phone's full screen, where every line already carries
           its own name tag on the tape and the rows are the board's height. */}
      {!(compact && fsActive) && (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5" style={{ borderTop: "1px solid var(--border-default)", background: "var(--bg-subtle)" }}>
        <LegendDot color="var(--color-flip)" label="Gamma Flip" />
        <LegendDot color="var(--color-bear)" label="Call Wall" />
        <LegendDot color="var(--color-bull)" label="Put Wall" />
        <LegendDot color="var(--color-maxpain)" label="Max Pain" />
        <LegendDot color="var(--color-pin)" label="Pin Strike" />
        <LegendDot color="var(--color-hazy)" label="VWAP" />
        {/* A line with too few candles to start from (a 200 on the daily
            chart, or on the radar's 4-minute candles) still gets its key, with
            the reason, rather than silently drawing nothing. */}
        {emaPool?.map((line) =>
          line.values.some((v) => v != null) ? (
            <LegendDot key={`ema-${line.slot}`} color={EMA_COLORS[line.slot]} label={`EMA ${line.length}`} />
          ) : (
            <LegendDot
              key={`ema-${line.slot}`}
              color={EMA_COLORS[line.slot]}
              label={`EMA ${line.length} · needs ${line.length} bars`}
              title={`An EMA ${line.length} starts once there are ${line.length} bars to average, and this chart has ${emaWarmup.length + allBars.length} at this timeframe. A shorter timeframe has more.`}
              muted
            />
          ),
        )}
        {centroidsOn && <LegendDot color="var(--color-bull)" label="Call Centroid" />}
        {centroidsOn && <LegendDot color="var(--color-bear)" label="Put Centroid" />}
        {sessionLinesOn && <LegendDot color="var(--text-secondary)" label="PD / PM" />}
        <LegendDot color="var(--color-accent-hot)" label="Last" />
        {live && overlays.ribbons && <RibbonKey />}
        {railStackingActive && (
          <span
            className="flex items-center gap-1.5"
            style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--text-secondary)", letterSpacing: "0.03em" }}
            title="Each rail bar is split by expiration: the nearest expiration sits at the zero line (boldest) and the furthest fans out to the tip (faintest)"
          >
            <span>near</span>
            <span
              style={{
                width: 28,
                height: 8,
                display: "inline-block",
                borderRadius: 2,
                background: "linear-gradient(90deg, var(--text-primary) 0%, color-mix(in srgb, var(--text-primary) 25%, transparent) 100%)",
              }}
            />
            <span>far</span>
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}>
          <Info size={12} />
          <span className="zg-eyebrow" style={{ fontSize: 9.5 }}>
            Dealer gamma computed by ZeroGEX ·{" "}
            {delayed
              ? "delayed ~15 min"
              : feedBehind
                ? `price feed ${futuresDelayLabel(feedAgeSeconds).toLowerCase()}`
                : "updates live"}
          </span>
        </div>
      </div>
      )}

      {/* ── Panelled rail ────────────────────────────────────────────────
          The page gave us an element across the tape's price band, so the rail
          is drawn there instead of in the chart's own column. The viewBox
          spans the SAME band (PAD_TOP..PRICE_BOTTOM), so `yPrice` puts a strike
          at the identical height it has on the candles — this is what makes a
          bar line up with its price on the tape — while the width is shaped to
          the element's aspect so `preserveAspectRatio="none"` scales x and y by
          the same factor and nothing is stretched.

          The gradients are re-declared here rather than referenced across from
          the chart's own <defs>: a url(#id) does resolve document-wide, but
          that would quietly make this panel depend on the chart's SVG still
          being mounted, which is exactly the coupling a portal should not add. */}
      {inPanel && strikePanelTarget
        ? createPortal(
            <svg
              width="100%"
              height="100%"
              viewBox={`0 ${panelVb.y} ${panelVb.w} ${panelVb.h}`}
              preserveAspectRatio="none"
              style={{ display: "block", overflow: "visible", cursor: "crosshair" }}
              role="img"
              aria-label="Dealer gamma by strike"
              onPointerMove={handlePanelPointerMove}
              onPointerLeave={handlePanelPointerLeave}
              onPointerDown={handlePanelPointerDown}
              onPointerUp={handlePanelPointerUp}
              onPointerCancel={() => {
                panelTapRef.current = null;
              }}
            >
              <defs>
                <linearGradient id={`${RAIL_POS_GRADIENT_ID}-panel`} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="var(--color-bull)" stopOpacity={0.12} />
                  <stop offset="100%" stopColor="var(--color-bull)" stopOpacity={0.55} />
                </linearGradient>
                <linearGradient id={`${RAIL_NEG_GRADIENT_ID}-panel`} x1="1" y1="0" x2="0" y2="0">
                  <stop offset="0%" stopColor="var(--color-bear)" stopOpacity={0.12} />
                  <stop offset="100%" stopColor="var(--color-bear)" stopOpacity={0.55} />
                </linearGradient>
              </defs>
              {railGroup}
              {panelGuide}
            </svg>,
            strikePanelTarget,
          )
        : null}

      {/* The strike panel's hover card. HTML over the panel rather than SVG in
          it, like the tape's card, so it reads at the UI's own type size; its
          own portal so the SVG above stays the panel's only drawing. */}
      {inPanel && strikePanelTarget && panelHover && panelCard
        ? createPortal(
            <PanelReadout pointer={{ x: panelHover.x, y: panelHover.y }} panel={panelBox ?? { width: panelHover.w, height: panelHover.h }} pinned={panelHover.touch}>
              {panelCard}
            </PanelReadout>,
            strikePanelTarget,
          )
        : null}

      {/* The rail's view controls follow it: on the panel when it is panelled,
          on this toolbar when it is not (see the toolbar block above). */}
      {inPanel && railControlsTarget ? createPortal(railViewControls, railControlsTarget) : null}
      {/* The after-close note sits on the same control row, live and delayed
          alike (the delayed panel has no view controls, but its book can have
          had the day's expired options taken out just the same). */}
      {inPanel && railControlsTarget && railExpiredChip ? createPortal(railExpiredChip, railControlsTarget) : null}
    </div>
    </>
  );
}

// ── Small presentational helpers ─────────────────────────────────────────────
// A bucket timestamp as one canonical ISO instant (so "…+00:00" and "…Z"
// spellings of the same moment are one request and one cache entry), or null
// when it does not parse.
function isoOrNull(ts: string | null | undefined): string | null {
  const ms = ts ? Date.parse(ts) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// Rebuild the gamma rail for a rewound moment from a bucket's per-strike net
// gamma. The live rail draws a smooth net-gamma-by-price density (two lobes
// peaking at the put-side / call-side walls); the raw bucket strikes are the
// same quantity but discrete and sign-alternating between neighbors, so plotted
// directly they read as a jagged, center-crossing silhouette (the "funky" rail).
// We convolve them with a Gaussian (bandwidth ≈ the strike spacing) onto a fine
// price grid to recover that clean silhouette, preserving the sign convention
// (positive net gamma → long-Γ lobe, green/right — same as the live rail).
function rewindRailCurve(strikes: StrikeProfileStrike[] | undefined): ProfilePoint[] {
  const rows = (strikes ?? [])
    .map((s) => ({ price: levelOrNull(s.strike), ng: levelOrNull(s.net_gamma) }))
    .filter((s): s is { price: number; ng: number } => s.price != null && s.ng != null)
    .sort((a, b) => a.price - b.price);
  if (rows.length < 2) return [];
  const lo = rows[0].price;
  const hi = rows[rows.length - 1].price;
  const span = hi - lo;
  if (!(span > 0)) return [];
  // Kernel bandwidth from the median strike gap (falls back to a fraction of the
  // span for irregular chains) so the smoothing tracks the strike granularity.
  const gaps: number[] = [];
  for (let i = 1; i < rows.length; i++) gaps.push(rows[i].price - rows[i - 1].price);
  gaps.sort((a, b) => a - b);
  const medGap = gaps[Math.floor(gaps.length / 2)] || span / rows.length;
  const sigma = Math.max(medGap * 1.1, span / 120);
  const N = 96;
  const out: ProfilePoint[] = [];
  for (let i = 0; i < N; i++) {
    const price = lo + (span * i) / (N - 1);
    let acc = 0;
    for (const r of rows) {
      const d = (price - r.price) / sigma;
      acc += r.ng * Math.exp(-0.5 * d * d);
    }
    out.push({ price, gex: acc });
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// Epoch-ms of a bar's (bucket-start) timestamp. Module-scoped so the playback
// interval can use it without becoming an effect dependency.
function barStartMs(arr: Bar[], idx: number): number {
  return new Date(arr[idx].timestamp).getTime();
}

// ET calendar-day key (YYYY-MM-DD in America/New_York) — used to anchor the
// rewind VWAP to the correct trading day.
const ET_DAY_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
function etDayKey(ts: string): string {
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? ET_DAY_FMT.format(d) : "";
}

// A chip's label is 9.5-unit JetBrains Mono (a 600/1000 advance) at 0.08em
// tracking, so each character steps 9.5 × 0.68 = 6.46 units (measured in the
// browser), and the text sits 6 units in. The box mirrors that on the right:
// 6 + the ink + 6, where the ink is every step but the last character's
// tracking. The old 14 + 5.6/char under-measured every label past four
// characters: CALL WALL touched its border, FLIP ↑ 739.57 and PIN · MODERATE
// ran 2-3 units past it, and NO FLIP IN SELECTED EXPIRIES ran 15.
function labelWidth(label: string): number {
  return 6 + label.length * 9.5 * 0.68 - 9.5 * 0.08 + 6;
}

/**
 * Vertical label de-collision for the right-hand price axis. Sorts tags by
 * their true y, then makes two passes — push overlapping tags down, then pull
 * the cluster back inside the bottom bound — so no two tags overlap while each
 * stays as close as possible to the price it marks. Returns the input objects
 * augmented with `yAdj` (the tag's drawn y); the reference line itself keeps
 * its true y, exactly like TradingView's axis.
 */
function spreadTags<T extends { y: number }>(items: T[], gap: number, top: number, bottom: number): Array<T & { yAdj: number }> {
  const arr = items.map((it) => ({ ...it, yAdj: it.y })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < arr.length; i++) {
    if (arr[i].yAdj < arr[i - 1].yAdj + gap) arr[i].yAdj = arr[i - 1].yAdj + gap;
  }
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].yAdj > bottom) arr[i].yAdj = bottom;
    if (i < arr.length - 1 && arr[i].yAdj > arr[i + 1].yAdj - gap) arr[i].yAdj = arr[i + 1].yAdj - gap;
    if (arr[i].yAdj < top) arr[i].yAdj = top;
  }
  return arr;
}

// The strike axis's width, in chart y-units: the widest strike's whole digits
// at the axis type size (mono, 0.6em a character), one more character so a
// half strike (687.5) still fits, and the padding either side of the labels.
function strikeAxisWidth(maxPrice: number): number {
  const digits = Number.isFinite(maxPrice) ? String(Math.floor(Math.abs(maxPrice))).length : 4;
  return Math.ceil((digits + 1) * STRIKE_AXIS_FONT * 0.6) + 10;
}

// On-bar $ gamma label for the per-strike rail bars. A halo (stroke painted
// under the fill) keeps it legible over the bars and the plot grid alike.
//
// The figure is painted in its bar's color, bull for calls and positive net,
// bear for puts and negative net, so the side reads at a glance. Callers pass
// that color through levelInk: the raw bull/bear cleared 4.5:1 on the halo's
// --bg-card in only 24 of 48 palette/side combinations, down to 2.36:1, and
// levelInk shades only those, same hue, until they clear it.
function RailBarLabel({ x, y, anchor, color, text }: { x: number; y: number; anchor: "start" | "end"; color: string; text: string }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontFamily="var(--font-mono)"
      fontSize={8.5}
      fontWeight={600}
      fill={color}
      style={{ paintOrder: "stroke", stroke: "var(--bg-card)", strokeWidth: 2.5, fontVariantNumeric: "tabular-nums" } as CSSProperties}
    >
      {text}
    </text>
  );
}

// `ink` is the price's colour. It has to be judged against this tag's own fill
// rather than against the page, because a level's colour does not follow the
// theme — see useChipInk. Callers pass chipInk(bg).
// `hollow` draws the tag as an outline in `bg` on the card instead of filled
// with it; `ink` is then read against the card, not against `bg`.
function PriceTag({ x, y, value, bg, ink, strong = false, arrow = null, hollow = false }: { x: number; y: number; value: string; bg: string; ink: string; strong?: boolean; arrow?: "up" | "down" | null; hollow?: boolean }) {
  const w = 8 + value.length * 6.6 + (arrow ? 8 : 0);
  const h = strong ? 18 : 15;
  return (
    <g transform={`translate(${x - w}, ${y})`}>
      {hollow ? (
        <rect x={0.5} y={-h / 2 + 0.5} width={w - 1} height={h - 1} rx={2} fill="var(--bg-card)" stroke={bg} strokeWidth={1} />
      ) : (
        <rect x={0} y={-h / 2} width={w} height={h} rx={2} fill={bg} />
      )}
      <text x={w / 2} y={strong ? 4 : 3.5} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={strong ? 12 : 10.5} fontWeight={strong ? 700 : 600} fill={ink} style={{ fontVariantNumeric: "tabular-nums" }}>
        {arrow === "up" ? "▲ " : arrow === "down" ? "▼ " : ""}
        {value}
      </text>
    </g>
  );
}

/**
 * Time left in the forming candle, hung under the last-price tag in the axis
 * gutter — the terminal convention, and the reason it sits there rather than
 * over the plot: it reads as part of the price column, not as another overlay.
 * The rule underneath fills left-to-right as the candle runs out.
 */
function BarCountdownTag({ x, y, label, progress }: { x: number; y: number; label: string; progress: number }) {
  const w = Math.max(34, 10 + label.length * 6.6);
  const h = 14;
  const filled = Math.max(0, Math.min(1, progress)) * (w - 4);
  return (
    <g transform={`translate(${x - w}, ${y})`} role="img">
      <title>{`${label} left in this candle`}</title>
      <rect x={0} y={-h / 2} width={w} height={h} rx={2} fill="var(--bg-card)" stroke="var(--color-accent-hot)" strokeWidth={0.8} opacity={0.95} />
      <text x={w / 2} y={2} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={9.5} fontWeight={600} fill="var(--color-accent-hot)" style={{ fontVariantNumeric: "tabular-nums" }}>
        {label}
      </text>
      <rect x={2} y={h / 2 - 2.6} width={w - 4} height={1.4} rx={0.7} fill="var(--color-accent-hot)" opacity={0.18} />
      {filled > 0 && <rect x={2} y={h / 2 - 2.6} width={filled} height={1.4} rx={0.7} fill="var(--color-accent-hot)" opacity={0.85} />}
    </g>
  );
}

function Row({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span style={{ color: "var(--text-muted)" }}>{k}</span>
      <span style={{ color: color ?? "var(--text-primary)", fontWeight: 600 }}>{v}</span>
    </div>
  );
}

/**
 * The strike panel's hover card, in the tape crosshair card's box. It sits
 * inside the panel, whose card clips anything hanging out of it, and its
 * height changes with what it lists, so it is placed from its own measured
 * size (core/strikePanelHover's readoutPlacement) rather than an estimate. The
 * position is written onto the node before paint, so following the pointer
 * costs no second render. `width: max-content` keeps the measured width from
 * depending on where the card was last put.
 */
function PanelReadout({
  pointer,
  panel,
  pinned,
  children,
}: {
  pointer: { x: number; y: number };
  panel: { width: number; height: number };
  pinned: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { left, top } = readoutPlacement(pointer, panel, { width: el.offsetWidth, height: el.offsetHeight }, pinned);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  });
  return (
    <div ref={ref} className="pointer-events-none absolute z-20" style={{ width: "max-content", minWidth: 196, maxWidth: "calc(100% - 12px)" }}>
      <div style={READOUT_CARD_STYLE}>{children}</div>
    </div>
  );
}

// Opacity slider for the ribbons — the one continuous layer setting, shown
// under the Ribbons switch in the Layers panel: a mono label, a short native
// range (keyboard and screen-reader friendly for free), and the value read out
// as a percent.
function RibbonOpacityControl({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const pct = Math.round(value * 100);
  return (
    <label
      className="flex items-center gap-1.5"
      title="Ribbon opacity&nbsp;- scales the orbs, their glow and their rim together. 100% is the tuned look; the default sits a notch under it so the tape leads."
      style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, letterSpacing: "0.04em", color: "var(--text-secondary)", height: 26, padding: "0 8px", border: "1px solid var(--border-default)", borderRadius: "var(--radius-control)", background: "var(--bg-card)" }}
    >
      <span style={{ textTransform: "uppercase" }}>Opacity</span>
      <input
        type="range"
        min={Math.round(RIBBON_OPACITY_MIN * 100)}
        max={Math.round(RIBBON_OPACITY_MAX * 100)}
        step={5}
        value={pct}
        onChange={(e) => onChange(clampRibbonOpacity(Number(e.target.value) / 100))}
        aria-label="Ribbon opacity"
        aria-valuetext={`${pct}%`}
        style={{ width: 76, accentColor: RIBBON_POS_GLOW, cursor: "pointer" }}
      />
      <span style={{ minWidth: 34, textAlign: "right", fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" }}>{pct}%</span>
    </label>
  );
}

// The EMAs' settings under their switch in Layers: one field per line, with
// its color (a switch for that line alone) and its length.
function EmaLinesControl({ lines, onChange }: { lines: EmaLine[]; onChange: (next: EmaLine[]) => void }) {
  const update = (slot: number, patch: Partial<EmaLine>) => onChange(lines.map((l, i) => (i === slot ? { ...l, ...patch } : l)));
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="EMA lines">
      {lines.map((line, slot) => (
        <EmaLineField
          key={slot}
          slot={slot}
          line={line}
          onToggle={() => update(slot, { on: !line.on })}
          onLength={(length) => update(slot, { length })}
        />
      ))}
    </div>
  );
}

// A length takes effect as soon as it reads as one the chart can draw, so the
// arrows and typing both move the line at once. Anything else is held as typed
// until Enter or leaving the field, which clamps it to 2-200 (or puts the old
// length back if it isn't a number). Escape drops an edit in progress; a second
// Escape closes the panel.
function EmaLineField({ slot, line, onToggle, onLength }: { slot: number; line: EmaLine; onToggle: () => void; onLength: (length: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const color = EMA_COLORS[slot];
  const settle = () => {
    if (draft == null) return;
    const next = clampEmaLength(draft, line.length);
    setDraft(null);
    if (next !== line.length) onLength(next);
  };
  return (
    <span
      className="flex items-center gap-1.5"
      style={{ height: 26, padding: "0 6px 0 4px", border: "1px solid var(--border-default)", borderRadius: "var(--radius-control)", background: "var(--bg-card)" }}
    >
      <button
        type="button"
        role="switch"
        aria-checked={line.on}
        aria-label={`EMA ${line.length}`}
        title={line.on ? `Hide the EMA ${line.length}` : `Show the EMA ${line.length}`}
        onClick={onToggle}
        style={{
          width: 14,
          height: 14,
          borderRadius: 3,
          border: `2px solid ${color}`,
          background: line.on ? color : "transparent",
          cursor: "pointer",
          flex: "0 0 auto",
        }}
      />
      <input
        type="number"
        inputMode="numeric"
        min={EMA_MIN_LENGTH}
        max={EMA_MAX_LENGTH}
        step={1}
        value={draft ?? String(line.length)}
        aria-label={`EMA line ${slot + 1} length, ${EMA_MIN_LENGTH} to ${EMA_MAX_LENGTH} bars`}
        title={`Length in bars, ${EMA_MIN_LENGTH} to ${EMA_MAX_LENGTH}`}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          const n = Number(text);
          if (text.trim() !== "" && Number.isInteger(n) && n >= EMA_MIN_LENGTH && n <= EMA_MAX_LENGTH && n !== line.length) onLength(n);
        }}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            settle();
          } else if (e.key === "Escape" && draft != null) {
            e.stopPropagation();
            setDraft(null);
          }
        }}
        // The type size is the class's (globals.css), which goes to 16px on a
        // touch screen so iOS doesn't zoom the page on focus.
        className="zg-gc-ema-length"
        style={{
          width: 46,
          height: 20,
          fontFamily: "var(--font-mono)",
          fontVariantNumeric: "tabular-nums",
          color: line.on ? "var(--text-primary)" : "var(--text-muted)",
          background: "transparent",
          border: "none",
          padding: 0,
        }}
      />
    </span>
  );
}

function OverlayPill({ label, color, active, onClick, title }: { label: string; color: string; active: boolean; onClick: () => void; title?: string }) {
  return (
    <button type="button" className="zg-gc-pill" data-active={active} onClick={onClick} style={{ ["--pill-color" as string]: color }} aria-pressed={active} title={title}>
      <span className="zg-gc-swatch" />
      {label}
    </button>
  );
}

// A tiny orb for the legend key, drawn like the tape's (an ellipse, not a dot).
function KeyOrb({ fill, ry, opacity }: { fill: string; ry: number; opacity: number }) {
  return (
    <svg width={14} height={12} viewBox="0 0 14 12" aria-hidden style={{ display: "inline-block", flex: "0 0 auto" }}>
      <ellipse cx={7} cy={6} rx={5.5} ry={ry} fill={fill} opacity={opacity} />
    </svg>
  );
}

// Legend key for the GEX ribbons: colour (sign), then the height + opacity
// scale (weight), then the full reading guide behind an info icon.
function RibbonKey() {
  return (
    <span
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1"
      style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--text-secondary)", letterSpacing: "0.03em" }}
    >
      <span style={{ color: "var(--text-muted)" }}>Ribbons</span>
      <span className="flex items-center gap-1 whitespace-nowrap" title="Gold: dealers net long gamma at the strike&nbsp;- a magnet and a brake">
        <KeyOrb fill={RIBBON_POS_GLOW} ry={4.5} opacity={0.9} />
        long &#915;
      </span>
      <span className="flex items-center gap-1 whitespace-nowrap" title="Violet: dealers net short gamma at the strike&nbsp;- an accelerant">
        <KeyOrb fill={RIBBON_NEG_GLOW} ry={4.5} opacity={0.9} />
        short &#915;
      </span>
      <span
        className="flex items-center gap-1 whitespace-nowrap"
        title="Height and opacity: the strike's net dealer gamma as a share of the heaviest strike on screen&nbsp;- a sliver is a light strike, a full lane is the wall"
      >
        <span className="flex items-center" style={{ gap: 1 }}>
          <KeyOrb fill="var(--text-primary)" ry={1.3} opacity={RIBBON_TIER_OPACITY.weak + 0.15} />
          <KeyOrb fill="var(--text-primary)" ry={2.8} opacity={RIBBON_TIER_OPACITY.mid + 0.15} />
          <KeyOrb fill="var(--text-primary)" ry={4.5} opacity={RIBBON_TIER_OPACITY.strong + 0.1} />
        </span>
        light &#8594; heavy
      </span>
      <TooltipWrapper text={RIBBON_GUIDE} />
    </span>
  );
}

function LegendDot({ color, label, title, muted = false }: { color: string; label: string; title?: string; muted?: boolean }) {
  return (
    <span
      className="flex items-center gap-1.5"
      title={title}
      style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: muted ? "var(--text-muted)" : "var(--text-secondary)", letterSpacing: "0.03em" }}
    >
      <span style={{ width: 12, height: 2, background: color, display: "inline-block", borderRadius: 1, opacity: muted ? 0.4 : 1 }} />
      {label}
    </span>
  );
}
