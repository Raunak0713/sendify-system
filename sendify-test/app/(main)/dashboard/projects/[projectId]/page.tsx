"use client";

import { useAuth } from "@clerk/clerk-react";
import Link from "next/link";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useParams, useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useState } from "react";
import { Id } from "@/convex/_generated/dataModel";
import { toast } from "sonner";

// Sending to yourself creates the project's first recipient.
const FirstRecipient = ({ projectId }: { projectId: Id<"projects"> }) => {
  const { userId } = useAuth();
  const send = useMutation(api.notification.createNotifications);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState<"idle" | "sending" | "failed">("idle");

  const addRecipient = async () => {
    if (!userId) return;
    setStatus("sending");
    try {
      await send({ projectId, userIds: [userId], content: "Your first Sendify demo notification.", idempotencyKey });
      toast.success("You are this project's first recipient");
    } catch {
      setStatus("failed");
    }
  };

  return (
    <div className="mt-4 space-y-3 rounded-lg border border-zinc-700 p-4">
      <p className="text-white/80">This project has no recipients yet. Send a sample to yourself to add the first one.</p>
      <Button disabled={!userId || status === "sending"} onClick={() => void addRecipient()}>
        {status === "sending" ? "Sending sample…" : "Send a sample to yourself"}
      </Button>
      {status === "failed" && <p role="alert" className="text-red-400">Could not confirm the sample. Trying again won&apos;t send it twice.</p>}
    </div>
  );
};

const ProjectPage = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const details = useQuery(api.project.getProjectById, isAuthenticated ? { projectId } : "skip");
  const deleteMember = useMutation(api.member.deleteMember);
  const changeProjectName = useMutation(api.project.changeProjectName);
  const deleteProject = useMutation(api.project.deleteProject);
  const [projectName, setProjectName] = useState<string>();

  const [testNotification, setTestNotification] = useState({
    content: "",
    buttonText: "",
    buttonUrl: "",
  });

  const handleMemberDelete = async (id: Id<"members">) => {
    await deleteMember({ id });
    toast.success("User deleted successfully");
  };

  const handleProjectNameChange = async (name: string) => {
    await changeProjectName({ id: projectId as Id<"projects">, name });
    toast.success("Project name changed successfully");
  };

  const handleProjectDelete = async () => {
    await deleteProject({ id: projectId as Id<"projects"> });
    toast.success("Project deleted successfully");
    router.push("/dashboard/projects");
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setTestNotification({ ...testNotification, [e.target.name]: e.target.value });
  };

  if (isLoading) return <p role="status" className="text-zinc-400">Loading project…</p>;
  if (!isAuthenticated) return <p className="text-zinc-400">Sign in to view the project.</p>;
  if (details === undefined) return <p role="status" className="text-zinc-400">Loading project…</p>;
  if (!details) {
    return (
      <div className="space-y-3 text-zinc-400">
        <p>This project doesn&apos;t exist or belongs to another account.</p>
        <Link href="/dashboard/projects" className="text-white underline">Back to projects</Link>
      </div>
    );
  }
  const { project, members } = details;

  return (
    <div className="p-8 bg-gradient-to-br from-zinc-900 to-black min-h-screen text-white">
      <h1 className="text-3xl font-bold mb-6 text-white/90">{project.name}</h1>

      {/* Tabs Section */}
      <Tabs defaultValue="members" className="w-full">
        <TabsList className="bg-zinc-800 border border-zinc-700">
          <TabsTrigger value="members" className="text-white/80 data-[state=active]:bg-zinc-700/50 data-[state=active]:text-white">
            Members
          </TabsTrigger>
          <TabsTrigger value="general" className="text-white/80 data-[state=active]:bg-zinc-700/50 data-[state=active]:text-white">
            General
          </TabsTrigger>
        </TabsList>

        {/* Members Tab */}
        <TabsContent value="members">
          {members.length === 0 && <FirstRecipient projectId={project._id} />}
          {members.length > 0 && <Table className="mt-4 border-collapse border border-zinc-700 rounded-lg overflow-hidden w-full">
            <TableHeader className="bg-zinc-700/30">
              <TableRow className="border-b border-zinc-700 hover:bg-transparent">
                <TableHead className="text-white/80 px-4 py-3 text-left w-12">#</TableHead>
                <TableHead className="text-white/80 px-4 py-3 flex-1">User ID</TableHead>
                <TableHead className="text-white/80 px-4 py-3 flex-1">Sendify User ID</TableHead>
                <TableHead className="text-white/80 px-4 py-3 flex-1">Send Notification</TableHead>
                <TableHead className="text-white/80 px-4 py-3 text-right w-16">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((member, index) => (
                <TableRow key={member._id} className="border-b border-zinc-800 hover:bg-transparent">
                  <TableCell className="text-white/70 px-4 py-3 text-left w-12">{index + 1}</TableCell>
                  <TableCell className="text-white/70 px-4 py-3 flex-1">{member.developerUserId}</TableCell>
                  <TableCell className="text-white/70 px-4 py-3 flex-1">{member._id}</TableCell>
                  
                  {/* Send Test Notification Popover */}
                  <TableCell className="text-white/70 px-4 py-3 flex-1">
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button>Send Test Notification</Button>
                      </PopoverTrigger>
                      <PopoverContent className="bg-zinc-900 text-white p-4 w-80 rounded-lg shadow-lg border-none">
                        <h3 className="text-lg font-semibold mb-2">Test Notification</h3>
                        <Textarea
                          name="content"
                          placeholder="Enter notification content"
                          value={testNotification.content}
                          onChange={handleInputChange}
                          className="w-full bg-zinc-800 border border-zinc-700 text-white/90 mb-2"
                        />
                        <Input
                          name="buttonText"
                          placeholder="Button Text (Optional)"
                          value={testNotification.buttonText}
                          onChange={handleInputChange}
                          className="w-full bg-zinc-800 border border-zinc-700 text-white/90 mb-2"
                        />
                        <Input
                          name="buttonUrl"
                          placeholder="Button URL (Optional)"
                          value={testNotification.buttonUrl}
                          onChange={handleInputChange}
                          className="w-full bg-zinc-800 border border-zinc-700 text-white/90 mb-4"
                        />
                        <Button className="w-full" variant={"destructive"}>Create Notification</Button>
                      </PopoverContent>
                    </Popover>
                  </TableCell>

                  {/* Delete Button */}
                  <TableCell className="text-right px-4 py-3 w-16">
                    <Button 
                      size="sm" 
                      variant="ghost" 
                      className="text-red-500 hover:bg-red-500/10 hover:text-red-400 px-3 py-2 rounded-md transition-all" 
                      onClick={() => handleMemberDelete(member._id)}
                    >
                      <Trash2 size={18} />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>}
        </TabsContent>

        {/* General Tab */}
        <TabsContent value="general">
          <div className="mt-4 space-y-4">
            {/* Change Project Name */}
            <div className="flex items-center gap-4">
              <label className="text-white/70 w-48">Change Project Name:</label>
              <Input
                placeholder="Enter new name"
                value={projectName ?? project.name}
                className="w-96 bg-zinc-800 border border-zinc-700 text-white/90"
                onChange={(e) => setProjectName(e.target.value)}
              />
              <Button className="bg-zinc-800 hover:bg-zinc-700 text-white/90" disabled={!projectName?.trim()} onClick={() => handleProjectNameChange(projectName ?? project.name)}>Save</Button>
            </div>

            {/* Delete Project */}
            <div className="flex items-center gap-4">
              <label className="text-white/70 w-48">Delete Project:</label>
              <Button variant="destructive" onClick={handleProjectDelete}>Delete</Button>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default ProjectPage;
