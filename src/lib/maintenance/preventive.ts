import { nextDue } from '@/lib/assets/maintenance-math';

export interface PreventiveTaskState {
  id: string;
  startsOn: string;
  frequencyMonths: number;
  lastDoneOn: string | null;
  /** True when an order generated for this task is still pending or in progress. */
  hasOpenOrder: boolean;
}

export interface DueOrder {
  taskId: string;
  dueOn: string;
}

/**
 * A preventive plan generates one work order when its next due date has
 * arrived and no generated order for it is still open. Completing the order
 * logs the task as done, which moves the next due date N months ahead.
 */
export function ordersToGenerate(tasks: PreventiveTaskState[], today: string): DueOrder[] {
  const due: DueOrder[] = [];
  for (const task of tasks) {
    if (task.hasOpenOrder) continue;
    const dueOn = nextDue(task.startsOn, task.frequencyMonths, task.lastDoneOn);
    if (dueOn <= today) due.push({ taskId: task.id, dueOn });
  }
  return due;
}
