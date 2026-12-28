CREATE TABLE settlement_reports (
    id CHAR(36) PRIMARY KEY,
    settlement_day DATE NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    row_count INT NOT NULL,
    matched INT NOT NULL,
    issue_count INT NOT NULL,
    report JSON NOT NULL,
    INDEX (created_at,id)
) ENGINE=InnoDB;
