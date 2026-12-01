const MODULE = 'report';
const REPORT_TYPE = 'traffic-usage';

const assertPayload = (payload) => {
    if (!payload || typeof payload !== 'object') {
        throw new Error('Invalid traffic usage report payload.');
    }
    if (payload.module !== MODULE) {
        throw new Error(`Invalid queue module: ${payload.module}`);
    }
    if (payload.report !== REPORT_TYPE) {
        throw new Error(`Invalid queue report type: ${payload.report}`);
    }
    if (!payload.app_id || !payload.date_start || !payload.date_end) {
        throw new Error('app_id, date_start, and date_end are required.');
    }
    return payload;
};

const normalizeBaseUrl = () => {
    const base = (
        process.env.OMNI_API_BASE_URL
        || process.env.LARAVEL_APP_URL
        || process.env.INTERNAL_BASE_URL
        || ''
    ).trim().replace(/\/$/, '');
    if (!base) {
        throw new Error('OMNI_API_BASE_URL (or LARAVEL_APP_URL) is not configured.');
    }
    return base;
};

const GLOBAL_CONSUME_PATH = 'api/reporting/traffic-usage/build/consume';

/**
 * Path dari Laravel harus memakai Hashids di URL. Message lama kadang berisi integer (513) setelah remote.auth.
 */
const resolveConsumeUrl = (payload) => {
    const base = normalizeBaseUrl();
    let path = (payload?.callback?.path || GLOBAL_CONSUME_PATH).replace(/^\//, '');

    const numericAppInPath = path.match(/^api\/(\d+)\//);
    if (numericAppInPath) {
        const hash = payload?.app_id_hash;
        if (hash && !/^\d+$/.test(String(hash))) {
            path = path.replace(`api/${numericAppInPath[1]}/`, `api/${hash}/`);
        } else {
            path = GLOBAL_CONSUME_PATH;
        }
    }

    return `${base}/${path}`;
};

const resolveBackdoorToken = () => {
    const token = (
        process.env.OMNI_BACKDOOR_TOKEN
        || process.env.LARAVEL_BACKDOOR_TOKEN
        || process.env.X_BACKDOOR_TOKEN
        || ''
    ).trim();
    if (!token) {
        throw new Error('OMNI_BACKDOOR_TOKEN is not configured.');
    }
    return token;
};

const parseHttpTimeoutMs = () => {
    const fromMs = parseInt(process.env.TRAFFIC_USAGE_BUILD_HTTP_TIMEOUT_MS, 10);
    if (Number.isFinite(fromMs) && fromMs > 0) {
        return fromMs;
    }
    const fromSec = parseInt(process.env.TRAFFIC_USAGE_BUILD_HTTP_TIMEOUT, 10);
    if (Number.isFinite(fromSec) && fromSec > 0) {
        return fromSec * 1000;
    }
    return 3_600_000;
};

module.exports = {
    assertPayload,
    normalizeBaseUrl,
    resolveConsumeUrl,
    resolveBackdoorToken,
    parseHttpTimeoutMs,
    MODULE,
    REPORT_TYPE,
};