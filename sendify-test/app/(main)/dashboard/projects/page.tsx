"use client";

import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface Project {
  _id: Id<"projects">;
  name: string;
}

const ProjectCard = ({ project } : { project: Project }) => {
  return (
    <Card className="w-full max-w-sm bg-transparent border-gray-100/20 text-white">
      <CardHeader>
        <CardTitle className="text-lg">{project.name}</CardTitle>
      </CardHeader>
    </Card>
  );
};

const ProjectsPage = () => {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const projects = useQuery(api.project.getAllProjects, isAuthenticated ? {} : "skip");

  if (isLoading) return <p className="text-zinc-400">Loading projects…</p>;
  if (!isAuthenticated) return <p className="text-zinc-400">Sign in to manage projects.</p>;

  return (
    <div className="p-5 text-white">
      {/* Display Projects */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5">
        {projects === undefined ? (
          <p role="status" className="text-zinc-400">Loading projects…</p>
        ) : projects.length > 0 ? (
          projects.map((project) => <ProjectCard key={project._id} project={project} />)
        ) : (
          <p className="text-zinc-400">You have no projects yet.</p>
        )}
      </div>
    </div>
  );
};

export default ProjectsPage;
