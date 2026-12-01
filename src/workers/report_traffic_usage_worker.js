const CONSTANTS = require('../config/constants');
const { startReportQueueWorker } = require('../helpers/report_queue_worker');

startReportQueueWorker({
    queueName: CONSTANTS.RABBITMQ.REPORT.QUEUES.TRAFFIC_USAGE_BUILD,
    label: 'report-traffic-usage-worker',
    prefetchEnvKey: 'RABBITMQ_REPORT_TRAFFIC_USAGE_PREFETCH',
});