-- Facebook posting: posted rows older than 30 days move here (same columns as post_queue; media/Queue).
CREATE TABLE post_queue_archive AS SELECT * FROM post_queue WHERE 0;
