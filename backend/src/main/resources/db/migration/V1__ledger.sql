CREATE TABLE accounts (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(80) NOT NULL UNIQUE,
    kind ENUM('ASSET','LIABILITY') NOT NULL DEFAULT 'LIABILITY',
    balance DECIMAL(20,2) NOT NULL DEFAULT 0,
    reserved DECIMAL(20,2) NOT NULL DEFAULT 0,
    CHECK (balance >= 0 AND reserved BETWEEN 0 AND balance)
) ENGINE=InnoDB;

INSERT INTO accounts (id, name, kind) VALUES (1, 'Sandbox cash', 'ASSET');

CREATE TABLE requests (
    request_key VARBINARY(96) PRIMARY KEY,
    payload VARBINARY(512) NOT NULL,
    operation_id CHAR(36) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE payments (
    id CHAR(36) PRIMARY KEY,
    payer BIGINT NOT NULL,
    payee BIGINT NOT NULL,
    amount DECIMAL(18,2) NOT NULL,
    state ENUM('PENDING','SETTLED','FAILED') NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    FOREIGN KEY (payer) REFERENCES accounts(id),
    FOREIGN KEY (payee) REFERENCES accounts(id),
    CHECK (payer <> payee AND payer > 1 AND payee > 1 AND amount > 0),
    INDEX (created_at, id), INDEX (state, updated_at)
) ENGINE=InnoDB;

-- One row is one balanced pair. Both legs share exactly one amount.
CREATE TABLE journal (
    seq BIGINT PRIMARY KEY AUTO_INCREMENT,
    operation_id CHAR(36) NOT NULL UNIQUE,
    debit BIGINT NOT NULL,
    credit BIGINT NOT NULL,
    amount DECIMAL(18,2) NOT NULL,
    posted_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (debit) REFERENCES accounts(id),
    FOREIGN KEY (credit) REFERENCES accounts(id),
    CHECK (amount > 0 AND debit <> credit AND credit > 1),
    INDEX (posted_at, operation_id)
) ENGINE=InnoDB;

CREATE VIEW ledger_entries AS
    SELECT operation_id, debit AS account_id, amount AS debit_amount, 0.00 AS credit_amount FROM journal
    UNION ALL
    SELECT operation_id, credit, 0.00, amount FROM journal;

CREATE TRIGGER journal_no_update BEFORE UPDATE ON journal FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Journal is append-only';
CREATE TRIGGER journal_no_delete BEFORE DELETE ON journal FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Journal is append-only';
