package com.ledgerflow.outbox;

import org.slf4j.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.*;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
@ConditionalOnProperty(name="ledger.worker-enabled", matchIfMissing=true)
class Worker {
    private static final Logger log = LoggerFactory.getLogger(Worker.class);
    private final Outbox outbox;

    Worker(Outbox outbox) { this.outbox = outbox; }

    @Scheduled(fixedDelay=500)
    void drain() {
        for (int i=0; i<50; i++) {
            var job = outbox.claim();
            if (job.isEmpty()) return;
            try {
                outbox.publish(job.get());
            } catch (RuntimeException ex) {
                log.error("Event {} attempt {} failed", job.get().id(), job.get().attempts(), ex);
                outbox.retry(job.get());
            }
        }
    }
}
