CREATE TABLE outbox (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    operation_id CHAR(36) NOT NULL,
    event_type VARCHAR(24) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    due TIMESTAMP(6) NULL DEFAULT CURRENT_TIMESTAMP(6),
    lease CHAR(36),
    attempts INT NOT NULL DEFAULT 0,
    status ENUM('READY','LEASED','DONE','DEAD') NOT NULL DEFAULT 'READY',
    UNIQUE (operation_id,event_type),
    INDEX (due,id),
    INDEX (status,id)
) ENGINE=InnoDB;

CREATE TABLE activity (
    event_id BIGINT PRIMARY KEY,
    operation_id CHAR(36) NOT NULL,
    event_type VARCHAR(24) NOT NULL,
    occurred_at TIMESTAMP(6) NOT NULL,
    published_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB;
