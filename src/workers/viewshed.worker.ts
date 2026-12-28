import type { WorkerRequest, WorkerResponse } from '../types';
import { createBrowserTerrariumLoader, TerrariumTileCache } from './tileCache';
import { ViewshedWorkerEngine } from './viewshedEngine';

interface ViewshedWorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
}

const workerScope = self as unknown as ViewshedWorkerScope;
const tileCache = new TerrariumTileCache(createBrowserTerrariumLoader());
const engine = new ViewshedWorkerEngine(tileCache, (message, transfer) => {
  if (transfer && transfer.length > 0) {
    workerScope.postMessage(message, transfer);
    return;
  }
  workerScope.postMessage(message);
});

workerScope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  void engine.handleMessage(event.data);
};
