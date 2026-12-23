// The whole server-side integration: static files and a relay.
//
// The relay part is the same whatever the game is, because the relay never
// looks inside a frame; the rest is serving the built files well.

using CCLLC.Coop;

var app = WebApplication.CreateBuilder(args).Build();

app.UseWebSockets();

app.Map("/ws/mp", async ctx =>
{
    if (!ctx.WebSockets.IsWebSocketRequest) { ctx.Response.StatusCode = 400; return; }
    using var socket = await ctx.WebSockets.AcceptWebSocketAsync();
    await Relay.Run(socket);
});

// Say what it is doing. Without this the relay is silent, and "is anyone
// playing?" can only be answered with a debugger.
Relay.Log = (evt, data) => Console.WriteLine(data is null ? $"relay: {evt}" : $"relay: {evt} {data}");
app.MapGet("/health/relay", () => Relay.Stats());

// A trailing slash is not cosmetic under a virtual directory: /MyGame without
// one makes the browser resolve every relative asset against the site root, and
// the page is blank. Harmless at a site root, so it is always here.
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path == "" && ctx.Request.PathBase.HasValue)
    {
        ctx.Response.Redirect($"{ctx.Request.PathBase}/{ctx.Request.QueryString}", permanent: false);
        return;
    }
    await next();
});

// How long a browser may keep what it was sent. Everything under /assets/ is
// named by its contents (Vite's hashes), so a new build is a new name: keep it
// for a year. The pages are not: without a header a browser guesses, and may
// show the build before a deploy for minutes after it. So they are checked
// every time (a 304 when nothing changed).
var files = new StaticFileOptions
{
    OnPrepareResponse = ctx =>
    {
        var hashed = ctx.Context.Request.Path.StartsWithSegments("/assets");
        ctx.Context.Response.Headers.CacheControl = hashed ? "public, max-age=31536000, immutable" : "no-cache";
    },
};

app.UseDefaultFiles();
app.UseStaticFiles(files);
// Routing after the static files, not first, where WebApplication puts it
// unless told. First, it picks the fallback below for a folder address like
// /demos/ before UseDefaultFiles can make it /demos/index.html, and every
// page but the home page answers with the home page.
app.UseRouting();
app.MapFallbackToFile("index.html", files);

Console.WriteLine("Burrow Brawl: http://localhost:5123  (open two windows)");
app.Run();
