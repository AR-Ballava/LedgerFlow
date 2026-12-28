package com.ledgerflow;

import jakarta.servlet.http.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.*;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

@Component
public class ApiGuard implements HandlerInterceptor, WebMvcConfigurer {
    private static final DefaultRedisScript<Long> LIMIT = new DefaultRedisScript<>("""
            local n = redis.call('INCR',KEYS[1])
            if n == 1 then redis.call('EXPIRE',KEYS[1],60) end
            return n
            """, Long.class);
    private final StringRedisTemplate redis;
    private final byte[] expected;

    public ApiGuard(StringRedisTemplate redis, @Value("${ledger.operator-token}") String token,
                    @Value("${ledger.webhook-secret}") String secret) {
        if (token.strip().length() < 32 || secret.strip().length() < 32 || token.equals(secret))
            throw new IllegalStateException("Use separate operator and webhook secrets of at least 32 characters.");
        this.redis = redis;
        this.expected = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
    }

    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this);
    }

    @Override public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Cache-Control", "no-store");
        String path = request.getRequestURI();
        if ("GET".equals(request.getMethod()) && (path.equals("/") ||
                handler instanceof org.springframework.web.servlet.resource.ResourceHttpRequestHandler)) return true;
        if (path.matches("/actuator/health(/(liveness|readiness))?") || path.equals("/error")) return true;
        boolean callback = path.equals("/api/webhooks");
        String auth = request.getHeader("Authorization");
        boolean authenticated = auth != null && MessageDigest.isEqual(expected, auth.getBytes(StandardCharsets.UTF_8));
        String bucket = callback ? "hook" : authenticated ? "operator" : "anonymous";
        try {
            Long count = redis.execute(LIMIT, List.of("lf:limit:" + bucket + ":" + request.getRemoteAddr()));
            if (count == null || count > (authenticated || callback ? 300 : 30)) {
                response.setHeader("Retry-After", "60");
                throw new Problem(429, "Too many requests. Retry in a minute.");
            }
        } catch (DataAccessException ex) {
            throw new Problem(503, "Rate limiter unavailable.");
        }
        if (!callback && !authenticated) throw new Problem(401, "Operator token required.");
        if ("POST".equals(request.getMethod())) {
            long size = request.getContentLengthLong();
            if (size < 0) throw new Problem(411, "Content-Length required.");
            if (size > (path.equals("/api/reconciliation") ? 1048576 : 8192))
                throw new Problem(413, "Request too large.");
        }
        return true;
    }
}
