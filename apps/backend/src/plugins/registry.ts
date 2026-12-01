import type { ModuleDescriptor } from '@opendeliver/shared';
import type { EnvConfig } from '../config/env.js';
import { DeliveryAlphaAdapter } from '../adapters/delivery-alpha.js';
import { DeliveryBetaAdapter } from '../adapters/delivery-beta.js';
import type { IMerchantAdapter } from '../adapters/merchant-adapter.js';
import {
  PromoCodeGeneratorWorkflow,
  type ICodeWorkflowModule
} from './modules/code-workflows.js';
import { defaultResourcePoolDescriptors } from './modules/resource-pools.js';

/**
 * Central plugin registry managing order workflows, resource pools, and code workflows.
 */
export class PluginRegistry {
  private readonly orderWorkflows = new Map<string, IMerchantAdapter>();
  private readonly resourcePools = new Map<string, ModuleDescriptor>();
  private readonly codeWorkflows = new Map<string, ICodeWorkflowModule>();
  private readonly allDescriptors = new Map<string, ModuleDescriptor>();

  registerOrderWorkflow(adapter: IMerchantAdapter): void {
    this.orderWorkflows.set(adapter.descriptor.id, adapter);
    this.allDescriptors.set(adapter.descriptor.id, adapter.descriptor);
  }

  registerResourcePool(descriptor: ModuleDescriptor): void {
    this.resourcePools.set(descriptor.id, descriptor);
    this.allDescriptors.set(descriptor.id, descriptor);
  }

  registerCodeWorkflow(workflow: ICodeWorkflowModule): void {
    this.codeWorkflows.set(workflow.descriptor.id, workflow);
    this.allDescriptors.set(workflow.descriptor.id, workflow.descriptor);
  }

  getOrderWorkflow(id: string): IMerchantAdapter | undefined {
    return this.orderWorkflows.get(id);
  }

  getResourcePool(id: string): ModuleDescriptor | undefined {
    return this.resourcePools.get(id);
  }

  getCodeWorkflow(id: string): ICodeWorkflowModule | undefined {
    return this.codeWorkflows.get(id);
  }

  getModuleDescriptor(id: string): ModuleDescriptor | undefined {
    return this.allDescriptors.get(id);
  }

  listOrderWorkflows(): IMerchantAdapter[] {
    return Array.from(this.orderWorkflows.values());
  }

  syncOrderWorkflowDescriptor(adapterId: string): void {
    const adapter = this.orderWorkflows.get(adapterId);
    if (adapter) {
      this.allDescriptors.set(adapterId, adapter.descriptor);
    }
  }

  listDescriptors(): ModuleDescriptor[] {
    return Array.from(this.allDescriptors.values());
  }

  listModules(): ModuleDescriptor[] {
    return this.listDescriptors();
  }
}

/**
 * Creates the default OpenDeliver plugin registry with all built-in modules registered.
 */
export function createDefaultRegistry(env: EnvConfig): PluginRegistry {
  const registry = new PluginRegistry();

  registry.registerOrderWorkflow(new DeliveryAlphaAdapter(env));
  registry.registerOrderWorkflow(new DeliveryBetaAdapter(env));

  for (const pool of defaultResourcePoolDescriptors) {
    registry.registerResourcePool(pool);
  }

  registry.registerCodeWorkflow(new PromoCodeGeneratorWorkflow());

  return registry;
}
