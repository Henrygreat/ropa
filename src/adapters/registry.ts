import { ChannelCategory, PlatformAdapter, PlatformId } from '../types/rupa';
import { BUILTIN_PLATFORM_ADAPTERS } from './catalog';

/**
 * PlatformAdapterRegistry decouples the Composer, Calendar, Approval Flow,
 * and Publishing Queue from individual social networks.
 * ENCIF can register a new network adapter at runtime or build time without
 * modifying any core workflow component.
 */
class PlatformAdapterRegistry {
  private adapters = new Map<PlatformId, PlatformAdapter>();

  constructor(initialAdapters: PlatformAdapter[]) {
    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
  }

  register(adapter: PlatformAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(platformId: PlatformId): PlatformAdapter {
    const found = this.adapters.get(platformId);
    if (!found) {
      throw new Error(`No platform adapter registered for "${platformId}"`);
    }
    return found;
  }

  listAll(): PlatformAdapter[] {
    return Array.from(this.adapters.values());
  }

  listByCategory(category: ChannelCategory): PlatformAdapter[] {
    return this.listAll().filter((a) => a.category === category);
  }
}

export const adapterRegistry = new PlatformAdapterRegistry(BUILTIN_PLATFORM_ADAPTERS);
