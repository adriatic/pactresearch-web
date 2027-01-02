import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { findLatestDiscussion } from "@/lib/findLatestDiscussion";
import { getBuildInfo } from "@/lib/buildInfo";
import { Workspace } from "./Workspace";

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const discussionId = await findLatestDiscussion(supabase, user.id);

  // Task U31b, 1.2-D1: the version line is no longer on this screen; its
  // text is shown in the About window instead.
  const { label, fullSha, commitUrl } = getBuildInfo();
  return (
    <Workspace
      initialDiscussionId={discussionId}
      build={{ label, fullSha, commitUrl }}
    />
  );
}
