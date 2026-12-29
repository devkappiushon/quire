export type LogFields = Readonly<Record<string, unknown>>;

export type LogLevel = "WARN" | "ERROR";

export const logLine = (level: LogLevel, message: string, annotations: LogFields, at: number) =>
  JSON.stringify({ message, level, timestamp: new Date(at).toISOString(), annotations });
