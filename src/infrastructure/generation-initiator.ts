import { AxiosInstance } from 'axios';
import FormData from 'form-data';
import { err, ok, Result } from 'neverthrow';
import { FilePath } from '../types/file/filePath.js';
import { FileService } from './file-service.js';
import { mapRequestError, ServiceError } from './service-error.js';

export interface GenerationRequest {
  /** The service's own `axiosInstance`, already carrying the base URL, the auth key and the timeout. */
  client: AxiosInstance;
  /** The endpoint the build is posted to, such as `/plugin`. */
  path: string;
  /** The zipped `src/` directory, sent as the `file` part. */
  build: FilePath;
  /** Form fields sent after the build, in this order. */
  fields?: Record<string, string>;
  /** Query parameters, such as the `origin` plugin and portal generation name themselves by. */
  params?: Record<string, string>;
}

/**
 * Posts the build to start a generation and returns its id. Every generation starts the same way, so
 * this is shared; what an endpoint needs beyond the build goes in `fields` and `params`. The status
 * fetch is not shared: each flow reads its own.
 */
export async function initiateGeneration({
  client,
  path,
  build,
  fields = {},
  params
}: GenerationRequest): Promise<Result<string, ServiceError>> {
  const buildFileStream = await new FileService().getStream(build);

  try {
    const formData = new FormData();
    formData.append('file', buildFileStream);
    for (const [name, value] of Object.entries(fields)) {
      formData.append(name, value);
    }

    const response = await client.post(path, formData, {
      headers: formData.getHeaders(),
      params,
      responseType: 'json'
    });

    const id = (response.data as { id?: string } | undefined)?.id;
    return id ? ok(id) : err(ServiceError.InvalidResponse);
  } catch (error) {
    return err(mapRequestError(error));
  } finally {
    buildFileStream.close();
  }
}
