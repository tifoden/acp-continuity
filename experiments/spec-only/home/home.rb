# frozen_string_literal: true

require_relative 'wire'

module Answer
  ID = 'acp.continuity.answer.v1'
  LIMITS = { 'brief' => 1000, 'regionHint' => 120 }.freeze
  LINK = %r{\Ahttps://[^[:space:]/?#@]+(?:[/?#][^[:space:]]*)?\z}
  module_function

  def text?(string, max)
    Wire.string?(string) && string.length <= max
  end

  def input(input, effect)
    Wire.check(effect == 'read' && Wire.shape?(input, ['question']) && text?(input['question'], 4000))
  end

  def context(context)
    context.each { |key, value| Wire.check(text?(value, LIMITS.fetch(key))) }
  end

  def output(output)
    Wire.check(Wire.shape?(output, %w[text sources]) && text?(output['text'], 16_000))
    sources = output['sources']
    Wire.check(sources.is_a?(Array) && sources.size <= 12)
    sources.each do |source|
      Wire.check(Wire.shape?(source, %w[title url]) && text?(source['title'], 240))
      Wire.check(text?(source['url'], 2048) && LINK.match?(source['url']))
    end
  end
end

class Home
  LOOKUP = 'org.example.lookup.v1'
  ROUTES = { 'org.example.route.read.v1' => 'read', 'org.example.route.write.v1' => 'write' }.freeze
  BUDGET = { 'priceMicros' => 'maxPriceMicros', 'retentionSeconds' => 'maxRetentionSeconds',
             'etaMs' => 'maxEtaMs' }.freeze
  OFFER = %w[op inReplyTo offerId skill locale effect priceMicros retentionSeconds
             etaMs requiredContext expiresAt].freeze
  RESULT = %w[op inReplyTo offerId skill priceMicros output].freeze
  Candidate = Data.define(:peer, :offer, :context, :rank)

  def initialize
    @reviews = []
    @sent = nil
  end

  def delegate(raw)
    Timeout.timeout(7.1) do
      configure(Wire.parse(raw, local: true))
      winner = collect.select { |candidate| current?(candidate.offer) }.min_by(&:rank)
      return status('no-route') unless winner

      accept(winner)
    end
  rescue StandardError
    @sent ? status('uncertain').merge(@sent) : status('no-route')
  end

  private

  def status(name)
    { 'status' => name, 'reviews' => @reviews }
  end

  def configure(config)
    Wire.check(config['version'] == '0.1')
    @peers, @skill, @input, @memory, @approval, policy =
      config.values_at('peers', 'skill', 'input', 'memory', 'approval', 'policy')
    Wire.check(@peers.is_a?(Array) && Wire::SKILL === @skill && @skill.size <= 128)
    %w[origin token].each do |key|
      values = @peers.map { |entry| entry.fetch(key) }
      Wire.check(values.uniq.size == values.size)
    end
    Wire.check(@input.is_a?(Hash) && @memory.is_a?(Hash) && policy.is_a?(Hash))
    Wire.check(%w[allow deny omit].include?(@approval))

    @allowed = policy.fetch('allowedContext', [])
    Wire.check(Wire.list?(@allowed))
    @proposal = { 'op' => 'propose', 'skill' => @skill,
                  'locale' => policy.fetch('locale', 'en'), 'effect' => policy.fetch('effect', 'read'),
                  'maxPriceMicros' => policy.fetch('maxPriceMicros', 0),
                  'maxRetentionSeconds' => policy.fetch('maxRetentionSeconds', 0),
                  'maxEtaMs' => policy.fetch('maxEtaMs', 30_000) }.freeze
    Wire.check(Wire::LOCALE === @proposal['locale'] && %w[read write].include?(@proposal['effect']))
    Wire.check(BUDGET.values.all? { |key| Wire.amount?(@proposal[key]) })
    case @skill
    when Answer::ID
      Answer.input(@input, @proposal['effect'])
    when LOOKUP, *ROUTES.keys
      Wire.check(@proposal['effect'] == ROUTES.fetch(@skill, 'read'))
      Wire.check(Wire.shape?(@input, ['query']) && @input['query'].is_a?(String))
    end
  end

  # Only discovery and negotiation can run concurrently. No worker can send an accept.
  def collect
    queue = Queue.new
    @peers.each_with_index { |settings, index| queue << [settings, index] }
    queue.close
    candidates = Queue.new
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 4.2
    workers = Array.new([@peers.size, 12].min) do
      Thread.new do
        while (entry = queue.pop)
          left = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
          break if left <= 0
          begin
            candidate = Timeout.timeout([left, 3.5].min) { negotiate(*entry) }
            candidates << candidate if candidate
          rescue StandardError
            # A bad card, unavailable peer or invalid quote affects this peer alone.
            next
          end
        end
      end
    end
    workers.each(&:join)
    candidates.close
    Array.new(candidates.size) { candidates.pop }
  ensure
    workers&.each(&:kill)
  end

  def negotiate(settings, index)
    peer = Peer.new(settings, index, @skill)
    peer.discover(@skill)
    offer = peer.post(*Wire.encode(@proposal))
    if offer['op'] == 'decline'
      Wire.check(Wire.shape?(offer, %w[op inReplyTo reason]))
      Wire.check(%w[skill locale effect price retention latency busy].include?(offer['reason']))
      return
    end
    Wire.check(offer['op'] == 'offer' && Wire.shape?(offer, OFFER))
    Wire.check(Wire::UUID === offer['offerId'] && current?(offer))
    Wire.check(%w[skill locale effect].all? { |key| offer[key] == @proposal[key] })
    BUDGET.each do |term, ceiling|
      Wire.check(Wire.amount?(offer[term]) && offer[term] <= @proposal[ceiling])
    end
    keys = offer['requiredContext']
    Wire.check(keys.is_a?(Array) && keys.size <= 32 && keys.uniq == keys)
    context = keys.to_h do |key|
      Wire.check(Wire::KEY === key && @allowed.include?(key) && peer.keys.include?(key))
      [key, @memory.fetch(key)]
    end.freeze
    case @skill
    when Answer::ID
      Answer.context(context)
    when LOOKUP
      Wire.check(context.empty?)
    when *ROUTES.keys
      allowed = ROUTES.fetch(@skill) == 'read' ? %w[district style] : ['district']
      Wire.check(context.key?('district') && (keys - allowed).empty?)
      Wire.check(context.values.all? { |value| value.is_a?(String) })
    end
    rank = [keys.size, *offer.values_at(*BUDGET.keys), peer.index]
    Candidate.new(peer, offer, context, rank)
  end

  def current?(offer)
    expiry = offer['expiresAt']
    now = Time.now.to_i
    expiry.is_a?(Integer) && expiry > now && expiry <= now + 120
  end

  def approved?(candidate)
    return candidate.offer['effect'] == 'read' if @approval == 'omit'

    @reviews << { 'provider' => candidate.peer.origin, 'offer' => candidate.offer,
                  'input' => @input, 'context' => candidate.context }.freeze
    @approval == 'allow'
  end

  def accept(candidate)
    peer, offer, context = candidate.peer, candidate.offer, candidate.context
    id, bytes = Wire.encode('op' => 'accept', 'offerId' => offer['offerId'],
                            'input' => @input, 'context' => context)
    Wire.check(current?(offer))
    return status('approval-required') unless approved?(candidate)

    result = peer.post(id, bytes) do
      # The connection is open. Switch to uncertain immediately before dispatch.
      Wire.check(current?(offer))
      @sent = { 'provider' => peer.origin, 'offerId' => offer['offerId'], 'messageId' => id }.freeze
    end
    Wire.check(result['op'] == 'result' && Wire.shape?(result, RESULT))
    Wire.check(%w[skill offerId priceMicros].all? { |key| result[key] == offer[key] })
    output = result['output']
    Wire.check(output.is_a?(Hash))
    case @skill
    when Answer::ID
      Answer.output(output)
    when LOOKUP
      Wire.check(output == { 'value' => @input.fetch('query') })
    when *ROUTES.keys
      Wire.check(Wire.shape?(output, ['ticket']) && Wire::UUID === output['ticket'])
    end
    status('ok').merge(@sent).merge('output' => output)
  end
end

if $PROGRAM_NAME == __FILE__
  STDOUT.binmode.write(JSON.generate(Home.new.delegate(STDIN.binmode.read)), "\n")
end
