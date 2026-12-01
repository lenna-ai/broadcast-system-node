const RabbitMQManager = require('../queue/rabbitmq_manager');
const TrafficUsageReportConsumer = require('../services/report/traffic_usage_report_consumer');
const { closeRabbitMQ } = require('../config/rabbitmq');
const { registerGracefulShutdown } = require('./graceful_shutdown');

const parseIntEnv = (key, fallback) => {
    const value = parseInt(process.env[key], 10);
    return Number.isFinite(value) ? value : fallback;
};

/**
 * Consumer report — tidak pakai DB pool; satu message = satu HTTP build ke Laravel.
 */
const startReportQueueWorker = ({
    queueName,
    label,
    prefetchEnvKey = 'RABBITMQ_REPORT_TRAFFIC_USAGE_PREFETCH',
}) => {
    const prefetchCount = Math.max(1, parseIntEnv(prefetchEnvKey, 1));

    const start = async () => {
        registerGracefulShutdown(async () => {
            await closeRabbitMQ();
        });

        await RabbitMQManager.connect();

        console.log(
            `[${label}] queue=${queueName} prefetch=${prefetchCount} (HTTP → Laravel consume)`
        );

        RabbitMQManager.consumer(queueName, async (payload) => {
            await TrafficUsageReportConsumer.consume(payload);
        }, prefetchCount);
    };

    return start().catch((error) => {
        console.error(`[${label}] startup error:`, error.message);
        process.exit(1);
    });
};

module.exports = { startReportQueueWorker };