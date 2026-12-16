using System.Security.Claims;
using System.Text.Json;
using A2A;
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;

// This narrow fixture accepts exactly one synthetic read contract.
sealed class LookupHandler(IHttpContextAccessor accessor) : IAgentHandler
{
    public const string Key = "fixture";
    public const string Extension = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9";
    public const string Skill = "org.example.lookup.v1";
    public const string Question = "Cedar Park 🌳";
    public static readonly JsonElement Proposal = JsonSerializer.SerializeToElement(new
    {
        op = "propose",
        skill = Skill,
        locale = "en",
        effect = "read",
        maxPriceMicros = 0,
        maxRetentionSeconds = 0,
        maxEtaMs = 30000
    });

    public static JsonElement Accept(string offerId) => JsonSerializer.SerializeToElement(new
    {
        op = "accept",
        offerId,
        input = new { query = Question },
        context = new { }
    });

    private readonly Dictionary<(string, string), long> offers = new();
    public int Executions { get; private set; }
    public int Requests { get; private set; }

    public async Task ExecuteAsync(RequestContext context, AgentEventQueue queue, CancellationToken ct)
    {
        string? caller = accessor.HttpContext?.User.FindFirstValue(ClaimTypes.NameIdentifier);
        var message = context.Message;
        if (caller is null || message.Role != Role.User || message.TaskId is not null ||
            message.Extensions is not [Extension] ||
            message.Parts is not [{ MediaType: "application/json", Data: { } data, Text: null, Url: null, Raw: null }])
            throw new A2AException("Invalid fixture message", A2AErrorCode.InvalidParams);

        JsonElement response;
        lock (offers)
        {
            Requests++;
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var inReplyTo = message.MessageId;
            if (JsonElement.DeepEquals(data, Proposal))
            {
                var offerId = Guid.NewGuid().ToString();
                var expiresAt = now + 60;
                offers.Add((caller, offerId), expiresAt);
                response = JsonSerializer.SerializeToElement(new
                {
                    op = "offer",
                    inReplyTo,
                    offerId,
                    skill = Skill,
                    locale = "en",
                    effect = "read",
                    priceMicros = 0,
                    retentionSeconds = 0,
                    etaMs = 100,
                    requiredContext = Array.Empty<string>(),
                    expiresAt
                });
            }
            else if (data.TryGetProperty("offerId", out var id) && id.GetString() is string offerId &&
                     JsonElement.DeepEquals(data, Accept(offerId)))
            {
                // A fixture-only mapping. A2A emits TASK_NOT_FOUND for this 404.
                if (!offers.Remove((caller, offerId), out var expiresAt) || expiresAt <= now)
                    throw new A2AException("Offer unavailable", A2AErrorCode.TaskNotFound);

                Executions++;
                response = JsonSerializer.SerializeToElement(new
                {
                    op = "result",
                    inReplyTo,
                    offerId,
                    skill = Skill,
                    priceMicros = 0,
                    output = new { value = data.GetProperty("input").GetProperty("query").GetString() }
                });
            }
            else
                throw new A2AException("Invalid fixture operation", A2AErrorCode.InvalidParams);
        }

        await queue.EnqueueMessageAsync(new Message
        {
            Role = Role.Agent,
            MessageId = Guid.NewGuid().ToString(),
            Extensions = [Extension],
            Parts = [new Part { MediaType = "application/json", Data = response }]
        }, ct);
    }
}

sealed class CountingStore : ITaskStore
{
    private readonly InMemoryTaskStore inner = new();
    public int Saves;
    public int Deletes;
    public Task SaveTaskAsync(string id, AgentTask task, CancellationToken ct)
    {
        Interlocked.Increment(ref Saves);
        return inner.SaveTaskAsync(id, task, ct);
    }
    public Task DeleteTaskAsync(string id, CancellationToken ct)
    {
        Interlocked.Increment(ref Deletes);
        return inner.DeleteTaskAsync(id, ct);
    }
    public Task<AgentTask?> GetTaskAsync(string id, CancellationToken ct) => inner.GetTaskAsync(id, ct);
    public Task<ListTasksResponse> ListTasksAsync(ListTasksRequest request, CancellationToken ct)
        => inner.ListTasksAsync(request, ct);
}

// Registration requires an AIAgent. Every model/session path fails if selected.
sealed class RegistrationOnly : AIAgent
{
    public override string Name => LookupHandler.Key;
    protected override ValueTask<AgentSession> CreateSessionCoreAsync(CancellationToken ct)
        => throw new NotSupportedException();
    protected override ValueTask<JsonElement> SerializeSessionCoreAsync(AgentSession session,
        JsonSerializerOptions? options, CancellationToken ct) => throw new NotSupportedException();
    protected override ValueTask<AgentSession> DeserializeSessionCoreAsync(JsonElement state,
        JsonSerializerOptions? options, CancellationToken ct) => throw new NotSupportedException();
    protected override Task<AgentResponse> RunCoreAsync(IEnumerable<ChatMessage> messages,
        AgentSession? session, AgentRunOptions? options, CancellationToken ct) => throw new NotSupportedException();
    protected override IAsyncEnumerable<AgentResponseUpdate> RunCoreStreamingAsync(IEnumerable<ChatMessage> messages,
        AgentSession? session, AgentRunOptions? options, CancellationToken ct) => throw new NotSupportedException();
}
