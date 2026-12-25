export interface OutlookHour {
  at: number;                  // start of the hour, epoch ms
  forecastPvW: number | null;  // from the weather forecast; null if not configured
  actualPvW: number | null;    // recorded average; null in the future
  houseW: number | null;       // recorded average, or the expected value in the future
  soc: number | null;          // recorded, or projected in the future
  projected: boolean;
}

export interface BatteryOutlook {
  soc: number;
  capacityKwh: number;
  usableKwh: number;               // stored energy above the minimum level
  hoursLeftNow: number | null;     // at the current net draw; null when not discharging
  hoursLeftAvg15: number | null;   // at the average net draw of the last 15 minutes
  hoursToFull: number | null;      // null when not charging
  minimumAt: number | null;        // when the projection first reaches the minimum
}

export interface Outlook {
  hours: OutlookHour[];                  // local today 00:00 to the end of tomorrow
  todayForecastKwh: number | null;
  todayActualKwh: number;
  tomorrowForecastKwh: number | null;
  consumptionNowW: number | null;        // everything consumed, car included
  consumptionAvg15W: number | null;
  battery: BatteryOutlook | null;        // null without batteryKwh or a fresh meter
}
