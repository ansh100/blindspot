import './styles.css';
import { DEFAULT_HOTSPOT, HOTSPOT_MAP, HOTSPOTS } from './data';
import { MapController } from './map/mapController';
import { TacticalShell } from './ui/shell';

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('Missing #app mount element');
  }

  const mapContainer = document.createElement('div');
  mapContainer.id = 'map-container';
  appRoot.append(mapContainer);

  const mapController = new MapController(mapContainer, DEFAULT_HOTSPOT);

  const shell = new TacticalShell(appRoot, HOTSPOTS, DEFAULT_HOTSPOT, {
    onSelectHotspot: (hotspotId) => {
      const hotspot = HOTSPOT_MAP[hotspotId];
      shell.setActiveHotspot(hotspot);
      mapController.flyToHotspot(hotspot);
    },
  });

  const unsubscribeView = mapController.onViewChange((view) => {
    shell.updateTelemetry(view);
  });

  window.addEventListener(
    'beforeunload',
    () => {
      unsubscribeView();
      mapController.destroy();
    },
    { once: true },
  );
}

bootstrap();
