# frozen_string_literal: true

require 'json'
require 'net/http'
require 'securerandom'
require 'timeout'

module Wire
  EXT = 'urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9'
  MEDIA = 'application/a2a+json'
  UUID = /\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z/
  SKILL = /\A[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+\.v[1-9][0-9]*\z/
  LOCALE = /\A[a-z]{2,3}(?:-[A-Z]{2})?\z/
  KEY = /\A[A-Za-z][A-Za-z0-9_.-]{0,63}\z/
  MAX_BYTES = 1_048_576
  MAX_NUMBER = 9_007_199_254_740_991
  MAX_AMOUNT = 2_147_483_647

  # JSON calls this constructor for numbers containing a decimal point or exponent.
  # Avoid Float rounding at the safe-integer bound or for near-integer quotes.
  class Decimal
    def self.new(raw)
      mantissa, exponent = raw.delete_prefix('-').split(/[Ee]/)
      whole, fraction = mantissa.split('.')
      digits = (whole + fraction.to_s).sub(/\A0+/, '')
      return 0 if digits.empty?

      exp = exponent.to_s.sub(/\A[+-]?0*/, '')
      # No exponent larger than the wire body could be offset by its mantissa.
      power = exp.length > 8 ? 100_000_000 : exp.to_i
      power = -power if exponent&.start_with?('-')
      position = digits.length + power - fraction.to_s.length
      raise RangeError if position > 16

      significant = digits[0..digits.rindex(/[^0]/)]
      if position >= significant.length
        value = significant.ljust(position, '0').to_i
        raise RangeError if value > MAX_NUMBER
        return raw.start_with?('-') ? -value : value
      end
      raise RangeError if position == 16 && digits[0, 16].to_i >= MAX_NUMBER

      # Only tokens already recognized as JSON numbers reach this point.
      JSON::Fragment.new(raw.freeze).freeze
    end
  end

  module_function

  def check(condition)
    raise ArgumentError unless condition
  end

  def shape?(obj, fields)
    obj.is_a?(Hash) && obj.size == fields.size && fields.all? { |name| obj.key?(name) }
  end

  def string?(value)
    value.is_a?(String) && !value.empty?
  end

  def list?(value)
    value.is_a?(Array) && value.all? { |entry| string?(entry) }
  end

  def amount?(value)
    value.is_a?(Integer) && value.between?(0, MAX_AMOUNT)
  end

  def tree(value, depth = 0, limit = 64)
    check(depth <= limit)
    case value
    when Hash
      value.each do |key, item|
        check(key.valid_encoding?)
        tree(item, depth + 1, limit)
      end
    when Array
      value.each { |item| tree(item, depth + 1, limit) }
    when Integer then check(value.abs <= MAX_NUMBER)
    when String then check(value.valid_encoding?)
    when JSON::Fragment, nil, true, false then nil
    else raise ArgumentError
    end
  end

  def parse(raw, local: false)
    check(local || raw.bytesize <= MAX_BYTES)
    raw.force_encoding(Encoding::UTF_8)
    check(raw.valid_encoding?)
    # Ruby JSON permits comments by default. No slash belongs outside a string.
    if raw.include?('/')
      quoted = false
      raw.scan(/\\.|["\/]/m) do |token|
        quoted = !quoted if token == '"'
        check(quoted) if token == '/'
      end
    end
    limit = local ? 100 : 64
    obj = JSON.parse(raw, max_nesting: limit + 1, allow_duplicate_key: false,
                     allow_invalid_escape: false, decimal_class: Decimal, freeze: true)
    check(obj.is_a?(Hash))
    tree(obj, 0, limit)
    obj
  end

  def encode(operation)
    id = SecureRandom.uuid
    message = { 'messageId' => id, 'role' => 'ROLE_USER', 'extensions' => [EXT],
                'parts' => [{ 'mediaType' => 'application/json', 'data' => operation }] }
    envelope = { 'message' => message }
    tree(envelope)
    body = JSON.generate(envelope)
    check(body.bytesize <= MAX_BYTES)
    [id, body.freeze]
  end

  def reply(envelope, id)
    check(!envelope.key?('task'))
    msg = envelope.fetch('message')
    check(msg.is_a?(Hash) && msg['role'] == 'ROLE_AGENT' && msg['extensions'] == [EXT])
    check(UUID === msg['messageId'] && msg['messageId'] != id)
    parts = msg['parts']
    check(parts.is_a?(Array) && parts.size == 1)
    part = parts.first
    check(part.is_a?(Hash) && part['mediaType'] == 'application/json')
    check(%w[text raw url].none? { |key| part.key?(key) })
    data = part['data']
    check(data.is_a?(Hash) && data['inReplyTo'] == id)
    data
  end

  def card(card, origin, skill)
    check(%w[name description version].all? { |key| string?(card[key]) })
    check(list?(card['defaultInputModes']) && list?(card['defaultOutputModes']))
    interfaces = card['supportedInterfaces']
    check(interfaces.is_a?(Array) && interfaces.all? do |entry|
      entry.is_a?(Hash) && %w[url protocolBinding protocolVersion].all? { |k| string?(entry[k]) }
    end)
    check(interfaces.any? do |entry|
      entry['url'] == origin + '/acp' && entry['protocolBinding'] == 'HTTP+JSON' &&
        entry['protocolVersion'] == '1.0'
    end)
    capabilities = card['capabilities']
    check(capabilities.is_a?(Hash) && capabilities['extensions'].is_a?(Array))
    extensions = capabilities['extensions']
    extensions.each do |entry|
      check(entry.is_a?(Hash) && string?(entry['uri']))
      if entry['uri'] == EXT
        check(entry['required'] == true && entry['params'].is_a?(Hash) &&
              entry['params']['version'] == '0.1')
      else
        check(!entry.key?('required') || entry['required'] == false)
      end
    end
    check(extensions.count { |entry| entry['uri'] == EXT } == 1)
    check(card['skills'].is_a?(Array))
    ids = card['skills'].map do |entry|
      check(entry.is_a?(Hash) && list?(entry['tags']))
      check(%w[id name description].all? { |key| string?(entry[key]) })
      entry['id']
    end
    check(ids.uniq.size == ids.size && ids.include?(skill))
  end
end

# Explicitly limited to the stdio adapter's literal loopback test origins.
class Peer
  attr_reader :origin, :index, :keys

  def initialize(settings, index, skill)
    Wire.check(settings.is_a?(Hash))
    @origin, @token, @keys, skills = settings.values_at('origin', 'token', 'contextKeys', 'skills')
    Wire.check(Wire.list?(skills) && skills.include?(skill) && Wire.list?(@keys))
    Wire.check(/\A[!-~]+\z/ === @token && Wire.string?(@origin))
    match = /\Ahttp:\/\/(127\.0\.0\.1|\[::1\])(?::([1-9][0-9]{0,4}))?\z/.match(@origin)
    Wire.check(match)
    @host = match[1].delete('[]')
    @port = match[2] ? match[2].to_i : 80
    Wire.check(@port <= 65_535 && (!match[2] || @port != 80))
    @index = index
  end

  def discover(skill)
    request = Net::HTTP::Get.new('/.well-known/agent-card.json', 'Accept-Encoding' => 'identity')
    request['Accept'] = 'application/json'
    Wire.card(exchange(request), @origin, skill)
  end

  def post(id, bytes, &before_send)
    request = Net::HTTP::Post.new('/acp/message:send', 'Accept-Encoding' => 'identity')
    request['Authorization'] = "Bearer #{@token}"
    request['A2A-Version'] = '1.0'
    request['A2A-Extensions'] = Wire::EXT
    request['Content-Type'] = request['Accept'] = Wire::MEDIA
    request.body = bytes
    Wire.reply(exchange(request, &before_send), id)
  end

  private

  def exchange(request)
    request['Host'] = @origin.delete_prefix('http://')
    request['Cache-Control'] = 'no-store'
    request['Connection'] = 'close'
    http = Net::HTTP.new(@host, @port, nil) # Do not use an environment proxy.
    http.max_retries = 0
    http.ignore_eof = false
    http.open_timeout = 1
    http.read_timeout = http.write_timeout = 2.5
    body = String.new(encoding: Encoding::BINARY)
    http.start do |connection|
      yield if block_given?
      connection.request(request) do |response|
        Wire.check(response.code == '200' && !response.key?('content-encoding'))
        type = response.get_fields('content-type')
        Wire.check(type&.size == 1)
        Wire.check(/\A#{Regexp.escape(request['Accept'])}(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\z/i.match?(type[0]))
        size = response['content-length']
        if size
          Wire.check(!response.key?('transfer-encoding') && /\A[0-9]+\z/.match?(size))
          Wire.check(size.to_i <= Wire::MAX_BYTES)
        elsif response.key?('transfer-encoding')
          Wire.check(response['transfer-encoding'].casecmp?('chunked'))
        end
        response.read_body do |chunk|
          Wire.check(body.bytesize + chunk.bytesize <= Wire::MAX_BYTES)
          body << chunk
        end
        Wire.check(!size || size.to_i == body.bytesize)
      end
    end
    Wire.parse(body)
  end
end
