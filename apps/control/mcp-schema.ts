import { Ajv } from 'ajv'
import { parentPort, workerData } from 'node:worker_threads'

const validator = new Ajv({ strict: false, validateFormats: false, ownProperties: true })
parentPort?.postMessage(validator.validate(workerData.schema, workerData.data))
