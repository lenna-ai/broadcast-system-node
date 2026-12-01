const queueInstances = parseInt(process.env.PM2_QUEUE_INSTANCES, 10) || 2;
const adiraQueueInstances = parseInt(process.env.PM2_ADIRA_QUEUE_INSTANCES, 10) || queueInstances;
const failedQueueInstances = parseInt(process.env.PM2_FAILED_QUEUE_INSTANCES, 10) || 1;
const reportTrafficUsageInstances = parseInt(process.env.PM2_REPORT_TRAFFIC_USAGE_INSTANCES, 10) || 1;

const envBlocks = {
    env: {
        DOTENV_CONFIG_PATH: './.env',
    },
    env_local: {
        NODE_ENV: 'local',
        DOTENV_CONFIG_PATH: './.env',
    },
    env_production: {
        NODE_ENV: 'production',
        DOTENV_CONFIG_PATH: './.env',
    },
};

const workerAppConfig = {
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    kill_timeout: 10000,
    min_uptime: 10000,
    exp_backoff_restart_delay: 1000,
    max_restarts: 20,
    exec_mode: 'fork',
    ...envBlocks,
};

const baseAppConfig = {
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    kill_timeout: 10000,
    ...envBlocks,
};

module.exports = {
    apps: [
        {
            name: 'broadcast|queue',
            script: './src/workers/broadcast_worker.js',
            instances: queueInstances,
            ...workerAppConfig,
        },
        {
            name: 'broadcast|queue|adira',
            script: './src/workers/broadcast_adira_worker.js',
            instances: adiraQueueInstances,
            ...workerAppConfig,
        },
        {
            name: 'broadcast|failed-queue',
            script: './src/workers/failed_worker.js',
            instances: failedQueueInstances,
            ...workerAppConfig,
        },
        {
            name: 'report|traffic-usage',
            script: './src/workers/report_traffic_usage_worker.js',
            instances: reportTrafficUsageInstances,
            ...workerAppConfig,
        },
        {
            name: 'broadcast|monitor',
            script: './src/workers/monitor_worker.js',
            instances: 1,
            exec_mode: 'fork',
            autorestart: true,
            watch: false,
            env: {
                NODE_ENV: 'development',
            },
            env_production: {
                NODE_ENV: 'production',
            },
        },
        {
            name: 'broadcast|server',
            script: './server.js',
            instances: 1,
            exec_mode: 'fork',
            ...baseAppConfig,
        },
        {
            name: 'broadcast|scheduler',
            script: './src/scheduler.js',
            instances: 1,
            exec_mode: 'fork',
            ...baseAppConfig,
        },
    ],
};
