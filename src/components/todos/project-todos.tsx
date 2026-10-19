"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Id } from "../../../convex/_generated/dataModel";
import { TodoList } from "./todo-list";

/** The to-do list for one production, as a section of its page. */
export function ProjectTodos({ projectId }: { projectId: Id<"projects"> }) {
  return (
    <Card className="mt-12">
      <CardHeader>
        <CardTitle>To do</CardTitle>
      </CardHeader>
      <CardContent>
        <TodoList projectId={projectId} />
      </CardContent>
    </Card>
  );
}
