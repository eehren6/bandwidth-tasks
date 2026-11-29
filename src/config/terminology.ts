export const DEFAULT_METRIC_NAME = 'Bandwidth';

export interface MetricTerminology {
  singular: string;
  short: string;
  lower: string;
}

export function getMetricTerminology(customName?: string): MetricTerminology {
  const cleaned = customName?.trim() || DEFAULT_METRIC_NAME;
  return {
    singular: cleaned,
    short: cleaned.length > 10 ? cleaned.slice(0, 9) + '…' : cleaned,
    lower: cleaned.toLowerCase(),
  };
}
