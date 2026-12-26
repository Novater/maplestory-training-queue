/**
 * For work that mustn't fail the request (Discord, the lobby list, notes to other objects): log
 * the error instead of dropping it silently. Logs show in the Cloudflare dashboard (Workers Logs).
 *   somePromise.catch(logErr('lobby put'))
 */
export const logError =
  (where: string) =>
  (e: unknown): undefined => {
    console.error(
      JSON.stringify({
        level: 'error',
        where,
        msg: e instanceof Error ? e.message : String(e),
      }),
    );
    return undefined;
  };
