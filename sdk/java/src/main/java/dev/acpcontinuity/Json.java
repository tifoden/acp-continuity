package dev.acpcontinuity;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Pattern;

/** Bounded JSON codec for the ACP profile. Decoded lists and maps are deeply immutable. */
final class Json {
    static final int LIMIT = 1 << 20;
    private static final BigDecimal MAX = BigDecimal.valueOf(9_007_199_254_740_991L);
    private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:[.][0-9]+)?(?:[eE][+-]?[0-9]+)?");

    static void check(boolean ok) {
        if (!ok) throw new IllegalArgumentException("Invalid ACP value");
    }

    @SuppressWarnings("unchecked")
    static Map<String,Object> object(Object obj) {
        check(obj instanceof Map<?,?>);
        return (Map<String,Object>)obj;
    }

    static List<?> list(Object obj) {
        check(obj instanceof List<?>);
        return (List<?>)obj;
    }

    static String text(Object obj) {
        check(obj instanceof String);
        return (String)obj;
    }

    static long integer(Object obj) {
        if (obj instanceof Long n) return n;
        if (obj instanceof BigDecimal n) return n.longValueExact();
        throw new IllegalArgumentException("Expected integral number");
    }

    static byte[] encode(Object value) {
        StringBuilder out = new StringBuilder();
        write(value, out, 0);
        byte[] raw = out.toString().getBytes(StandardCharsets.UTF_8);
        check(raw.length <= LIMIT);
        return raw;
    }

    // Snapshot a heterogeneous application map once, before any approval or concurrent I/O.
    static Map<String,Object> freeze(Map<String,?> input) {
        return decode(encode(input));
    }

    private static void quote(String s, StringBuilder out) {
        check(s.length() <= LIMIT && StandardCharsets.UTF_8.newEncoder().canEncode(s));
        out.append('"');
        for (int i=0; i<s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 32) out.append("\\u00").append(Character.forDigit(c / 16, 16)).append(Character.forDigit(c % 16, 16));
            else out.append(c);
        }
        out.append('"');
    }

    private static void write(Object v, StringBuilder out, int depth) {
        check(depth <= 64 && out.length() <= LIMIT);
        if (v == null || v instanceof Boolean) out.append(v);
        else if (v instanceof String s) quote(s, out);
        else if (v instanceof Map<?,?> map) {
            out.append('{');
            boolean comma = false;
            for (var entry : map.entrySet()) {
                if (comma) out.append(',');
                comma = true;
                quote(text(entry.getKey()), out);
                out.append(':');
                write(entry.getValue(), out, depth + 1);
            }
            out.append('}');
        } else if (v instanceof List<?> list) {
            out.append('[');
            boolean comma = false;
            for (Object item : list) {
                if (comma) out.append(',');
                comma = true;
                write(item, out, depth + 1);
            }
            out.append(']');
        } else {
            check(v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte
                || v instanceof BigDecimal || v instanceof BigInteger || v instanceof Double || v instanceof Float);
            String number = v.toString();
            parseNumber(number);
            out.append(number);
        }
        check(out.length() <= LIMIT);
    }

    static Map<String,Object> decode(byte[] raw) {
        check(raw.length <= LIMIT);
        try {
            Json reader = new Json(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString());
            Object value = reader.read(0);
            reader.space();
            check(reader.i == reader.src.length());
            return object(value);
        } catch (CharacterCodingException e) {
            throw new IllegalArgumentException("Invalid UTF-8");
        }
    }

    private final String src;
    private int i = 0;
    private Json(String src) { this.src = src; }
    private char next() { return i < src.length() ? src.charAt(i) : 0; }
    private boolean take(char c) {
        if (next() != c) return false;
        i++;
        return true;
    }
    private void space() { while (" \r\n\t".indexOf(next()) >= 0) i++; }

    private String string() {
        check(take('"'));
        StringBuilder out = new StringBuilder();
        while (!take('"')) {
            check(next() >= 32);
            if (!take('\\')) { out.append(src.charAt(i++)); continue; }
            check(i < src.length());
            char code = src.charAt(i++);
            if (code == 'u') {
                int n = 0;
                for (int j = 0; j < 4; j++) {
                    int digit = Character.digit(next(), 16);
                    check(next() < 128 && digit >= 0);
                    n = n*16 + digit;
                    i++;
                }
                out.append((char)n);
            } else {
                int index = "\"\\/bfnrt".indexOf(code);
                check(index >= 0);
                out.append("\"\\/\b\f\n\r\t".charAt(index));
            }
        }
        check(StandardCharsets.UTF_8.newEncoder().canEncode(out));
        return out.toString();
    }

    private static Number parseNumber(String token) {
        check(NUMBER.matcher(token).matches());
        try {
            var n = new BigDecimal(token);
            check(n.abs().compareTo(MAX) <= 0);
            if (n.scale() == 0) return n.longValueExact();
            return n;
        } catch (NumberFormatException | ArithmeticException ex) {
            throw new IllegalArgumentException("Invalid JSON number");
        }
    }

    private Object read(int depth) {
        check(depth <= 64);
        space();
        if (next() == '"') return string();
        if (take('{')) {
            Map<String,Object> map = new LinkedHashMap<>();
            space();
            if (take('}')) return Map.of();
            do {
                space();
                String key = string();
                space();
                check(!map.containsKey(key) && take(':'));
                map.put(key, read(depth+1));
                space();
            } while (take(','));
            check(take('}'));
            return Collections.unmodifiableMap(map);
        }
        if (take('[')) {
            List<Object> list = new ArrayList<>();
            space();
            if (take(']')) return List.of();
            do {
                list.add(read(depth+1));
                space();
            } while (take(','));
            check(take(']'));
            return Collections.unmodifiableList(list);
        }
        int start = i;
        while (i < src.length() && ",]} \r\n\t".indexOf(next()) < 0) i++;
        String token = src.substring(start, i);
        return switch (token) {
            case "null" -> null;
            case "true" -> true;
            case "false" -> false;
            default -> parseNumber(token);
        };
    }
}
