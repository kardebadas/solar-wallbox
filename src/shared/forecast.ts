export const FORECAST_PROVIDERS = ['open-meteo', 'met-norway', 'forecast-solar'] as const;
export type ForecastProvider = (typeof FORECAST_PROVIDERS)[number];

export interface ForecastStatus {
  provider: ForecastProvider;
  fetchedAt: number | null;    // of the forecast in use; null without one
  error: string | null;        // why the last try failed
}
