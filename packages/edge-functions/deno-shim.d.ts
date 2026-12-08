// Just enough of the Deno globals for `tsc` to check the Edge Functions in Node.
declare namespace Deno {
  const env: { get(name: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>): unknown;
}
