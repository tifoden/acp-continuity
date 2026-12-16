using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using A2A;
using static LookupHandler;

const string Path = "/acp/message:send";
const string Media = "application/a2a+json";
var builder = WebApplication.CreateBuilder();
builder.Logging.ClearProviders();
builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
builder.Services.AddHttpContextAccessor();
var store = new CountingStore();
var storeResolved = false;
builder.Services.AddKeyedSingleton<ITaskStore>(Key, (_, _) =>
{
    storeResolved = true;
    return store;
});
builder.Services.AddKeyedSingleton<IAgentHandler, LookupHandler>(Key);
builder.Services.AddA2AServer(new RegistrationOnly());

await using var app = builder.Build();
var handler = (LookupHandler)app.Services.GetRequiredKeyedService<IAgentHandler>(Key);
var server = app.Services.GetRequiredKeyedService<A2AServer>(Key);
Require(server.GetType() == typeof(A2AServer) && storeResolved, "keyed task store was not resolved");
var alice = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
var bob = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
app.Use(async (ctx, next) =>
{
    var request = ctx.Request;
    if (request.Method != "POST" || request.Path != Path)
    {
        ctx.Response.StatusCode = 404;
        return;
    }
    var token = request.Headers.Authorization.ToString();
    var name = token == $"Bearer {alice}" ? "A" : token == $"Bearer {bob}" ? "B" : null;
    if (name is null)
    {
        ctx.Response.StatusCode = 401;
        return;
    }
    if (request.Headers["A2A-Version"] != "1.0" || request.Headers["A2A-Extensions"] != Extension)
    {
        ctx.Response.StatusCode = 400;
        return;
    }
    ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, name)], "fixture"));
    ctx.Response.Headers.CacheControl = "no-store";
    await next(ctx);
});
app.MapA2AHttpJson(Key, "/acp");
await app.StartAsync();
try
{
    using var client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false })
    {
        BaseAddress = new Uri(app.Urls.Single()),
        Timeout = TimeSpan.FromSeconds(10)
    };
    async Task<JsonElement> Send(string token, JsonElement body, int status)
    {
        string messageId = Guid.NewGuid().ToString();
        var envelope = new
        {
            message = new
            {
                role = "ROLE_USER",
                messageId,
                extensions = new[] { Extension },
                parts = new[] { new { mediaType = "application/json", data = body } }
            }
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, Path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.Add("A2A-Version", "1.0");
        request.Headers.Add("A2A-Extensions", Extension);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue(Media));
        request.Content = new StringContent(JsonSerializer.Serialize(envelope), Encoding.UTF8, Media);
        using var response = await client.SendAsync(request);
        string raw = await response.Content.ReadAsStringAsync();
        Require((int)response.StatusCode == status, $"expected {status}, received {(int)response.StatusCode}");
        Require(response.Content.Headers.ContentType?.MediaType == Media, "wrong content type");
        Require(response.Headers.CacheControl?.NoStore == true, "missing no-store");
        using var doc = JsonDocument.Parse(raw);
        var root = doc.RootElement;
        Require(!root.TryGetProperty("task", out _), "unexpected task");
        if (status == 404)
        {
            var error = root.GetProperty("error");
            Require(!root.TryGetProperty("message", out _)
                && error.GetProperty("status").GetString() == "NOT_FOUND"
                && error.GetProperty("message").GetString() == "Offer unavailable"
                && error.GetProperty("details")[0].GetProperty("reason").GetString() == "TASK_NOT_FOUND",
                "unexpected error mapping");
            return default;
        }
        var message = root.GetProperty("message");
        Require(message.GetProperty("role").GetString() == "ROLE_AGENT"
            && !message.TryGetProperty("taskId", out _)
            && message.GetProperty("messageId").GetString() != messageId
            && message.GetProperty("extensions").EnumerateArray().Single().GetString() == Extension,
            "expected a direct reply");
        var part = message.GetProperty("parts").EnumerateArray().Single();
        var reply = part.GetProperty("data");
        Require(!part.TryGetProperty("text", out _) && !part.TryGetProperty("raw", out _)
            && !part.TryGetProperty("url", out _), "mixed content");
        Require(part.GetProperty("mediaType").GetString() == "application/json"
            && reply.GetProperty("inReplyTo").GetString() == messageId, "incorrect reply correlation");
        return reply.Clone();
    }

    var offer = await Send(alice, Proposal, 200);
    var id = offer.GetProperty("offerId").GetString()!;
    Require(offer.GetProperty("op").GetString() == "offer"
        && offer.GetProperty("skill").GetString() == Skill
        && offer.GetProperty("effect").GetString() == "read"
        && offer.GetProperty("locale").GetString() == "en"
        && offer.GetProperty("priceMicros").GetInt32() == 0
        && offer.GetProperty("retentionSeconds").GetInt32() == 0
        && offer.GetProperty("etaMs").GetInt32() == 100
        && offer.GetProperty("requiredContext").GetArrayLength() == 0
        && offer.GetProperty("expiresAt").GetInt64() > DateTimeOffset.UtcNow.ToUnixTimeSeconds()
        && Guid.TryParseExact(id, "D", out var offerId) && offerId.Version == 4
        && handler.Executions == 0, "invalid or prematurely executed offer");
    var accept = Accept(id);
    await Send(bob, accept, 404);
    Require(handler.Executions == 0, "other principal executed");
    var result = await Send(alice, accept, 200);
    Require(result.GetProperty("op").GetString() == "result" && result.GetProperty("offerId").GetString() == id
        && result.GetProperty("skill").GetString() == Skill && result.GetProperty("priceMicros").GetInt32() == 0
        && result.GetProperty("output").GetProperty("value").GetString() == Question, "wrong result");
    await Send(alice, accept, 404);
    Require(handler.Executions == 1 && handler.Requests == 4, "unexpected dispatch counts");
    Require(store.Saves == 0 && store.Deletes == 0, "task store received writes");
    Console.WriteLine("PASS  keyed A2AServer resolved the instrumented ITaskStore");
    Console.WriteLine("PASS  keyed IAgentHandler • A offer 200 → B 404 → A result 200 → A replay 404");
    Console.WriteLine("PASS  both fixture refusals use TASK_NOT_FOUND");
    Console.WriteLine($"PASS  direct messages 2 • executions {handler.Executions} • task saves {store.Saves} • deletes {store.Deletes}");
}
finally
{
    await app.StopAsync();
}

static void Require(bool ok, string message)
{
    if (!ok) throw new InvalidOperationException(message);
}
