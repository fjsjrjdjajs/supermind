/*
Copyright (C) 2023-2026 SuperMind

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

*/
export type PerformanceSummary = {
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
}

export type PerformanceSeriesPoint = {
  ts: number
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
}

export type PerformanceGroup = {
  group: string
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  series: PerformanceSeriesPoint[]
  hourly_success_series?: SuccessRatePoint[]
}

type ModelMeasurements = {
  summary?: PerformanceSummary | null
  series?: PerformanceSeriesPoint[]
  hourly_series?: PerformanceSeriesPoint[]
  window_start?: number
  window_end?: number
  model_name: string
  series_schema?: string
  bucket_seconds?: number
  groups: PerformanceGroup[]
}

export type PerformanceMetricsData = {
  success: boolean
  message?: string
  data: ModelMeasurements & {
    channel_tests_unavailable?: boolean
    channel_tests?: ModelMeasurements & { sample_count: number }
  }
}

export type SuccessRatePoint = { ts: number; success_rate: number }

export type PerfModelSummary = {
  model_name: string
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  recent_success_series?: SuccessRatePoint[]
  request_count?: number
}

type SummaryMeasurements<T extends PerfModelSummary> = {
  summary?: PerformanceSummary | null
  window_start?: number
  window_end?: number
  models: T[]
  recent_success_series?: Record<string, SuccessRatePoint[]>
}

export type PerfSummaryAllData = {
  success: boolean
  message?: string
  data: SummaryMeasurements<PerfModelSummary> & {
    channel_tests_unavailable?: boolean
    channel_tests?: SummaryMeasurements<
      PerfModelSummary & { sample_count: number }
    >
  }
}
