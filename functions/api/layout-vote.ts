import { d1LayoutVoteStore, handleLayoutVote } from '../../src/lib/layout-vote-handler';

type PagesContext = {
  request: Request;
  env: { LAYOUT_VOTES?: Parameters<typeof d1LayoutVoteStore>[0] };
};

export async function onRequest({ request, env }: PagesContext): Promise<Response> {
  return handleLayoutVote(request, env.LAYOUT_VOTES ? d1LayoutVoteStore(env.LAYOUT_VOTES) : null);
}
