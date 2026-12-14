/** Small shared navigator facade; sendBeacon intentionally performs no I/O. */
export class EngineNavigator {
  readonly __auroraLuaNavigator = true;
  readonly userAgent = 'AuroraEngine/1.0 (Motor de renderizado propio)';
  readonly language = 'es';
  readonly languages: readonly string[] = Object.freeze(['es']);
  readonly platform = 'AuroraSandbox';

  sendBeacon(_url?: string, _data?: string | null): number {
    return 0;
  }
}
