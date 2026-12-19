import { WIND_DIRS, type DayForecast, type WeatherKind, type WeatherState, type WindDir } from "@avg/shared";
import { gameMinutesToTicks } from "./config.ts";
import type { Rng } from "./rng.ts";
import { dayNumber, logEvent, type World } from "./world.ts";

export const FORECAST_DAYS = 5;

/** Direction the wind blows TOWARDS, for a wind named by where it comes FROM (a north wind blows south). */
export const WIND_VEC: Record<WindDir, { x: number; y: number }> = {
  N: { x: 0, y: 1 }, NE: { x: -Math.SQRT1_2, y: Math.SQRT1_2 }, E: { x: -1, y: 0 }, SE: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  S: { x: 0, y: -1 }, SW: { x: Math.SQRT1_2, y: -Math.SQRT1_2 }, W: { x: 1, y: 0 }, NW: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
};
/** An edit to today's weather takes this long to arrive. */
const TODAY_CHANGE_MINUTES = 60;

function rollDay(rng: Rng, day: number, prev?: DayForecast): DayForecast {
  // Weather tends to persist; droughts and storms are rarer.
  let weather: WeatherKind;
  const r = rng.next();
  if (prev && rng.chance(0.35)) weather = prev.weather === "storm" ? "rain" : prev.weather;
  else if (r < 0.6) weather = "clear";
  else if (r < 0.82) weather = "rain";
  else if (r < 0.92) weather = "storm";
  else weather = "drought";
  const wind: WindDir = prev && rng.chance(0.6) ? prev.wind : rng.pick(WIND_DIRS);
  const base = weather === "storm" ? 0.7 : weather === "rain" ? 0.4 : 0.2;
  return { day, weather, wind, windStrength: Math.min(1, base + rng.next() * 0.3), edited: false };
}

export function createWeather(rng: Rng): WeatherState {
  const forecast: DayForecast[] = [];
  // Day 0 is always clear so the village gets a gentle start.
  forecast.push({ day: 0, weather: "clear", wind: rng.pick(WIND_DIRS), windStrength: 0.2, edited: false });
  for (let d = 1; d < FORECAST_DAYS; d++) forecast.push(rollDay(rng, d, forecast[d - 1]));
  const today = forecast[0]!;
  return { current: today.weather, wind: today.wind, windStrength: today.windStrength, forecast };
}

/**
 * Called every tick. Rolls the forecast at midnight and applies pending changes.
 * Returns the new weather when a divine change arrives (so villagers can notice it).
 */
export function updateWeather(w: World): WeatherKind | undefined {
  const ws = w.weather;
  const day = dayNumber(w);
  if (ws.forecast[0] && ws.forecast[0].day < day) {
    while (ws.forecast.length && ws.forecast[0]!.day < day) ws.forecast.shift();
    while (ws.forecast.length < FORECAST_DAYS) {
      const prev = ws.forecast[ws.forecast.length - 1];
      ws.forecast.push(rollDay(w.rng, (prev?.day ?? day - 1) + 1, prev));
    }
    const today = ws.forecast[0]!;
    if (today.weather !== ws.current) {
      // Natural change at dawn-ish: arrive over an hour.
      ws.pending = { weather: today.weather, atTick: w.tick + gameMinutesToTicks(TODAY_CHANGE_MINUTES), divine: false };
    }
    ws.wind = today.wind;
    ws.windStrength = today.windStrength;
  }
  if (ws.pending && w.tick >= ws.pending.atTick) {
    const { weather, divine } = ws.pending;
    ws.pending = undefined;
    if (weather !== ws.current) {
      ws.current = weather;
      logEvent(w, "weather", `The weather turns to ${weather}${divine ? " (by divine will)" : ""}.`);
      if (divine) return weather;
    }
  }
  return undefined;
}

/**
 * God edits a forecast day. Editing today changes the sky within the hour, and the
 * villagers may notice that as a divine act.
 */
export function editForecast(
  w: World,
  day: number,
  change: Partial<Pick<DayForecast, "weather" | "wind" | "windStrength">>,
): boolean {
  const f = w.weather.forecast.find((d) => d.day === day);
  if (!f) return false;
  if (change.weather) f.weather = change.weather;
  if (change.wind) f.wind = change.wind;
  if (change.windStrength !== undefined) f.windStrength = Math.max(0, Math.min(1, change.windStrength));
  f.edited = true;
  if (day === dayNumber(w)) {
    w.weather.wind = f.wind;
    w.weather.windStrength = f.windStrength;
    if (f.weather !== w.weather.current) {
      w.weather.pending = {
        weather: f.weather,
        atTick: w.tick + gameMinutesToTicks(TODAY_CHANGE_MINUTES),
        divine: true,
      };
    }
  }
  return true;
}
