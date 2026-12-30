CREATE TABLE service_policy(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), policy jsonb NOT NULL DEFAULT '{}');
INSERT INTO service_policy DEFAULT VALUES;
