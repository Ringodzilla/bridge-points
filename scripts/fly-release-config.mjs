// Launch policy: keep Fly.io suspend/scale-to-zero and migration approval gate.
import { parse } from "smol-toml";

export function flyReleaseFindings(source) {
  let config;
  try {
    config = parse(source);
  } catch {
    return ["fly.toml: invalid TOML"];
  }
  const findings = [];
  if (config.primary_region !== "nrt") findings.push("primary_region must be nrt");
  if (config.http_service?.auto_stop_machines !== "suspend") findings.push("http_service.auto_stop_machines must be suspend");
  if (config.http_service?.min_machines_running !== 0) findings.push("http_service.min_machines_running must be 0");
  if (config.http_service?.auto_start_machines !== true) findings.push("http_service.auto_start_machines must be true");
  if (config.deploy?.release_command !== "npm run release:migrate") findings.push("deploy.release_command must retain the migration approval gate");
  return findings;
}
