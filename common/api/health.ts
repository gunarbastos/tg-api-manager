export interface HealthResponse {
  status: "ok";
  service: "tgam-api";
  database: "ok";
  version: string;
  timestamp: string;
}
