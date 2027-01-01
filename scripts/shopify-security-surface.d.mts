type AppConfig = {
  access_scopes?: { scopes?: string | string[]; optional_scopes?: string | string[] };
  app_proxy?: unknown;
  network_access?: unknown;
};
type Extension = { type?: string; targeting?: Array<{ target?: string }>; target?: string };
export function appConfigFindings(config: AppConfig): string[];
export function extensionFindings(config: Extension | { extensions: Extension[] }): string[];
export function usesScriptTags(source: string): boolean;
export function reviewShopifySecuritySurface(root: string): string[];
