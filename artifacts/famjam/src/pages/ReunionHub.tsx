import { Link, useLocation } from "wouter";
import { useGetReunionByCode, getGetReunionByCodeQueryKey, useGetReunionSummary, getGetReunionSummaryQueryKey, useCreateSponsorshipContribution, useGetMyContributions, getGetMyContributionsQueryKey, getGetSponsorshipFundQueryKey, useListMyRegistrations, getListMyRegistrationsQueryKey } from "@workspace/api-client-react";
import { format } from "date-fns";
import { CalendarDays, ClipboardList, DollarSign, MapPin, Users, Edit3, ArrowRight, Home, Heart, Vote, History, ChevronDown, GraduationCap, Wallet } from "lucide-react";
import { Skeleton } from "../components/ui/skeleton";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { bannerBranchFees } from "../lib/bannerBranchFees";
import { useListBranchFeeOptions, getListBranchFeeOptionsQueryKey, useListMyBranchFeeElections, getListMyBranchFeeElectionsQueryKey } from "@workspace/api-client-react";
import { BranchFeeCard } from "../components/payments/BranchFeeCard";
import { useUser } from "@clerk/react";
import { describeFee, describeTierRange, computeTotal, feeApplies } from "../lib/fees";
import { addOnPriceRange } from "../lib/addOns";
import { AttendeeFeeBreakdown } from "../components/AttendeeFeeBreakdown";
import { saveLastReunionCode, clearLastReunionCode, getLastReunionCode } from "../lib/lastReunion";
import { eventCodePath } from "../lib/eventCode";
import { getEventCountdownLabel, getRegistrationMomentumLabel, millisecondsUntilNextDay } from "../lib/eventMomentum";
import { Greeting } from "../components/Greeting";
import { ZelleRecipientCard } from "../components/payments/ZelleRecipientCard";
import { SpecialInstructionsNote, approvedInstructions } from "../components/payments/SpecialInstructionsNote";
import { SubmitPayment } from "../components/SubmitPayment";
import { memberBalance } from "../lib/memberBalance";
import { useEffect } from "react";
import { money } from "../components/payments/money";
import { PlainText } from "../components/PlainText";
import { HotelBlock } from "../components/HotelBlock";
import { ChecklistHeroButton, ChecklistPanel, useChecklistController } from "../components/checklist/MemberChecklist";
import { useGetGraduatePage, getGetGraduatePageQueryKey } from "@workspace/api-client-react";
import { DEFAULT_WELCOME_HEADING, defaultWelcomeDescription } from "../lib/homeContent";

/**
 * Cross-fading hero background slideshow. With a single image it renders it
 * statically (no timer); with several, it advances at the configured interval
 * and loops back to the first slide.
 */
function HeroSlideshow({ images, intervalSeconds }: { images: string[]; intervalSeconds: number }) {
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    setCurrent(0);
    if (images.length < 2) return;
    const seconds = Math.min(8, Math.max(3, intervalSeconds || 3));
    const timer = setInterval(() => {
      setCurrent((i) => (i + 1) % images.length);
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [images.join("|"), intervalSeconds, images.length]);

  return (
    <>
      {images.map((url, i) => (
        <img
          key={url + i}
          src={`${import.meta.env.BASE_URL}api/storage${url}`}
          alt=""
          aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-1000 ${
            i === current ? "opacity-100" : "opacity-0"
          }`}
        />
      ))}
    </>
  );
}

export function ReunionHub({ params }: { params: { code: string } }) {
  const code = params.code?.toUpperCase();
  const [, setLocation] = useLocation();
  const { isSignedIn } = useUser();
  const [contributionAmount, setContributionAmount] = useState("");
  const [contributorName, setContributorName] = useState("");
  const [showThankYou, setShowThankYou] = useState(false);
  const [isSponsorDialogOpen, setIsSponsorDialogOpen] = useState(false);
  const [showPayments, setShowPayments] = useState(false);
  const [showAllFees, setShowAllFees] = useState(false);
  const [showHeroFees, setShowHeroFees] = useState(false);
  const [countdownNow, setCountdownNow] = useState(() => new Date());

  const [showChecklist, setShowChecklist] = useState(false);
  const revealPayments = () => {
    setShowPayments(true);
    // Wait a tick so the section is rendered before scrolling
    setTimeout(() => {
      document.getElementById("payments-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };
  const queryClient = useQueryClient();
  
  const createContribution = useCreateSponsorshipContribution();

  const { data: reunion, isLoading, isError } = useGetReunionByCode(code, {
    query: { 
      enabled: !!code,
      retry: false
    , queryKey: getGetReunionByCodeQueryKey(code) }
  });

  const { data: branchOptions } = useListBranchFeeOptions(reunion?.id ?? 0, {
    query: { enabled: !!isSignedIn && !!reunion, queryKey: getListBranchFeeOptionsQueryKey(reunion?.id ?? 0) },
  });
  const branchRates = bannerBranchFees(branchOptions?.options ?? [], reunion?.branches.length ?? 0);
  const hasListedFees = !!reunion?.fees.length || branchRates.length > 0;

  const checklist = useChecklistController(reunion?.id);
  const graduateQ = useGetGraduatePage(reunion?.id ?? 0, {
    query: { enabled: !!reunion?.id, retry: false, queryKey: getGetGraduatePageQueryKey(reunion?.id ?? 0) },
  });
  const { data: reunionSummary } = useGetReunionSummary(reunion?.id ?? 0, {
    query: {
      enabled: !!reunion?.id,
      queryKey: getGetReunionSummaryQueryKey(reunion?.id ?? 0),
    },
  });

  useEffect(() => {
    const scheduleRefresh = () => {
      const now = new Date();
      setCountdownNow(now);
      return window.setTimeout(scheduleRefresh, millisecondsUntilNextDay(now));
    };

    const timer = window.setTimeout(scheduleRefresh, millisecondsUntilNextDay(new Date()));
    return () => window.clearTimeout(timer);
  }, []);

  const { data: myRegistrations } = useListMyRegistrations({
    query: { enabled: isSignedIn, queryKey: getListMyRegistrationsQueryKey() }
  });

  const myActiveRegistrations = (myRegistrations ?? []).filter(
    (r) => r.reunionId === reunion?.id && r.status === "active"
  );
  const myRegistration = myActiveRegistrations[0];
  const myAccountTotal = myActiveRegistrations.reduce(
    (sum, r) => sum + (r.ledger ? r.ledger.chargeCents / 100 : computeTotal(reunion?.fees ?? [], r.attendees, r.selectedFeeIds ?? [], r.addOns ?? [])),
    0,
  );
  const { data: myContributionsData } = useGetMyContributions(reunion?.id ?? 0, {
    query: { 
      enabled: isSignedIn && !!reunion?.id,
      queryKey: getGetMyContributionsQueryKey(reunion?.id ?? 0)
    }
  });
  const myContributionsTotal = (myContributionsData?.contributions ?? []).reduce(
    (sum, c) => sum + c.amount,
    0,
  );
  // Branch special fees I chose to pay (full fee, once per branch). Independent
  // of registrations: a fee-only member has no attendees but still pays here.
  const myElectionsQ = useListMyBranchFeeElections(reunion?.id ?? 0, {
    query: { enabled: isSignedIn && !!reunion, queryKey: getListMyBranchFeeElectionsQueryKey(reunion?.id ?? 0) },
  });
  const myElections = myElectionsQ.data?.elections ?? [];
  const myBalance = memberBalance(myActiveRegistrations, myContributionsData?.contributions ?? [], reunion?.fees ?? [], myElections);
  const remainingFor = (r: (typeof myActiveRegistrations)[number]) => myBalance.remainingCentsFor(r) / 100;
  const myUnpaidRegistrations = myBalance.unpaid;
  const myPendingChipIns = myBalance.pendingChipIns;
  const payableBranchFees = myElections
    .filter((e) => e.status === "unpaid" && e.collecting)
    .map((e) => ({ electionId: e.id, branchId: e.branchId, branchName: e.branchName, label: e.label, amountCents: e.amountCents }));
  const myPaymentStatus = myBalance.status;
  const myOutstandingCents = myBalance.outstandingCents;
  const myOutstandingTotal = myOutstandingCents / 100;
  const myFirstUnpaidRegistration = myUnpaidRegistrations[0];
  // Every event visit starts collapsed, regardless of outstanding balances.
  useEffect(() => {
    setShowPayments(false);
    setShowChecklist(false);
  }, [code]);

  // Remember the last successfully visited reunion so the Home nav can return here;
  // forget it if the code turns out to be invalid.
  useEffect(() => {
    if (reunion) {
      saveLastReunionCode(reunion.code);
    } else if (isError && getLastReunionCode() === code) {
      clearLastReunionCode();
    }
  }, [reunion, isError, code]);

  const handleContribute = () => {
    if (!reunion) return;
    const amount = parseInt(contributionAmount, 10);
    if (isNaN(amount) || amount <= 0) return;
    
    createContribution.mutate({
      reunionId: reunion.id,
      data: {
        amount,
        contributorName: contributorName || undefined,
      }
    }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetMyContributionsQueryKey(reunion.id) });
        queryClient.invalidateQueries({ queryKey: getGetSponsorshipFundQueryKey(reunion.id) });
        setShowThankYou(true);
        setTimeout(() => {
          setIsSponsorDialogOpen(false);
          setShowThankYou(false);
          setContributionAmount("");
          setContributorName("");
        }, 3000);
      }
    });
  };

  // Slideshow images: the new ordered list, falling back to the legacy single hero image.
  const heroImages =
    reunion && (reunion.heroImageUrls?.length ?? 0) > 0
      ? reunion.heroImageUrls!
      : reunion?.heroImageUrl
        ? [reunion.heroImageUrl]
        : [];
  const countdownLabel = reunion
    ? getEventCountdownLabel(new Date(reunion.startDate), new Date(reunion.endDate), countdownNow)
    : "";

  if (isLoading) {
    return (
      <div className="max-w-3xl mx-auto py-12">
        <Skeleton className="h-40 rounded-3xl mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Skeleton className="h-64 rounded-3xl" />
          <Skeleton className="h-64 rounded-3xl" />
        </div>
      </div>
    );
  }

  if (isError || !reunion) {
    return (
      <div className="max-w-xl mx-auto py-20 text-center">
        <h1 className="font-serif text-5xl font-bold mb-4">Reunion Not Found</h1>
        <p className="text-lg text-muted-foreground mb-8">
          We couldn't find a reunion with the Event Code <span className="font-mono font-bold bg-muted px-2 py-1 rounded">{code}</span>.
        </p>
        <Button onClick={() => setLocation("/join")} variant="outline" size="lg" className="rounded-full">
          Try another Event Code
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 pb-12 animate-in fade-in zoom-in-95 duration-500">
      <div className="relative rounded-3xl overflow-hidden bg-primary shadow-xl text-primary-foreground p-8 md:p-12">
        {heroImages.length > 0 ? (
          <>
            <HeroSlideshow images={heroImages} intervalSeconds={reunion.heroRotationSeconds ?? 3} />
            {/* Dark scrim so hero text stays readable over any image */}
            <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/50 to-black/30 pointer-events-none" />
          </>
        ) : (
          <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
            <Users className="w-64 h-64" />
          </div>
        )}
        <div className="relative z-10">
          {(myRegistration || (myContributionsData?.contributions.length ?? 0) > 0 || myElections.length > 0) && (
            <button
              type="button"
              onClick={revealPayments}
              className="inline-block text-left bg-white/15 backdrop-blur-sm border border-white/25 rounded-2xl px-5 py-3 mb-6 hover:bg-white/25 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              aria-label="View payment and contribution details"
            >
              <p className="text-sm font-bold uppercase tracking-widest text-white/70">
                Your Total Due
                <span className="font-serif text-2xl font-bold text-white normal-case tracking-normal ml-3">
                  {money(myPaymentStatus === "pending" ? myOutstandingCents : 0)}
                </span>
              </p>
              <span className={`inline-block mt-2 px-3 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide ${
                myPaymentStatus === 'paid' ? 'bg-green-300/90 text-green-950' :
                myPaymentStatus === 'waived' ? 'bg-white/25 text-white' :
                'bg-amber-300/90 text-amber-950'
              }`}>
                {myPaymentStatus === 'pending' ? 'Payment verification pending' : myPaymentStatus}
              </span>
              <span className="block mt-1.5 text-xs font-medium text-white/60 underline underline-offset-2">
                View payment details
              </span>
            </button>
          )}
          <h1 className="font-serif text-5xl md:text-6xl font-bold mb-4 drop-shadow-md">
            {reunion.name}
          </h1>
          <Greeting className="font-serif text-2xl md:text-3xl font-bold mb-2 drop-shadow-md" />
          {isSignedIn && (
            <div className="my-4 md:my-0 md:absolute md:bottom-0 md:right-0 md:z-20">
              <ChecklistHeroButton
                data={checklist.query.data}
                isError={checklist.query.isError}
                isRefetching={checklist.query.isFetching}
                open={showChecklist}
                onToggle={() => setShowChecklist((v) => !v)}
                onRetry={() => checklist.query.refetch()}
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-lg font-medium">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5" />
              <span>
                {format(new Date(reunion.startDate), 'MMM d')} – {format(new Date(reunion.endDate), 'MMM d, yyyy')}
              </span>
            </div>
            <span className="font-bold text-white/90">{countdownLabel}</span>
          </div>
          <div className="mt-6 pt-5 border-t border-white/20 md:pr-80">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
              <div className="flex items-center gap-2 text-base font-bold text-white/90">
                <Users className="w-5 h-5" />
                {reunionSummary
                  ? getRegistrationMomentumLabel(reunionSummary.totalRegistrations)
                  : "Registrations and counting"}
              </div>
              {hasListedFees && (
              <button
                type="button"
                onClick={() => setShowHeroFees((v) => !v)}
                aria-expanded={showHeroFees}
                className="flex items-center gap-1.5 self-start rounded text-xs font-bold uppercase tracking-widest text-white/70 transition-colors hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:self-auto"
              >
                <DollarSign className="w-3.5 h-3.5" /> {showHeroFees ? "Hide" : "Show"} Fees &amp; Dues
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showHeroFees ? "rotate-180" : ""}`} />
              </button>
              )}
            </div>
            {showHeroFees && hasListedFees && (
              <div className="mt-4 flex max-w-xl flex-col gap-2 animate-in fade-in slide-in-from-top-1 duration-200">
                {reunion.fees.map((fee) => {
                  const tiers = !fee.isAddOn && fee.chargeType === "per_person" ? (fee.ageTiers ?? []) : [];
                  return (
                    <div key={fee.id} className="grid grid-cols-2 items-baseline gap-x-4">
                      <span className="font-semibold">
                        {fee.label}
                        {fee.isOptional && (
                          <span className="ml-2 text-xs font-medium text-white/60 uppercase tracking-wide">optional</span>
                        )}
                      </span>
                      <span className="text-white/85 text-left">
                        {fee.isAddOn ? addOnPriceRange(fee) : `$${fee.amount} ${fee.chargeType === "flat" ? "flat" : "per person"}`}
                        {tiers.map((tier, i) => (
                          <span key={i} className="block">
                            {describeTierRange(tier)}: {tier.amount === 0 ? "free" : `$${tier.amount}`}
                          </span>
                        ))}
                      </span>
                    </div>
                  );
                })}
                {branchRates.map(rate => (
                  <div key={`branch-${rate.amountCents}`} className="grid grid-cols-2 items-baseline gap-x-4">
                    <span className="font-semibold break-words">
                      {rate.label}
                      {rate.branches && <span className="block text-sm font-normal text-white/85">{rate.branches}</span>}
                    </span>
                    <span className="text-white/85">{money(rate.amountCents)} per branch</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {isSignedIn && showChecklist && checklist.query.data?.enabled && (
        <ChecklistPanel
          data={checklist.query.data}
          isError={checklist.query.isError}
          pendingItemId={checklist.pendingItemId}
          itemErrors={checklist.itemErrors}
          onToggleItem={checklist.toggleItem}
          onClose={() => setShowChecklist(false)}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 flex flex-col gap-6">
          <div className="bg-card border shadow-sm rounded-3xl p-8">
            <h2 data-testid="text-welcome-heading" className="font-serif text-2xl font-bold mb-4">{reunion.welcomeHeading?.trim() || DEFAULT_WELCOME_HEADING}</h2>
            <PlainText
              text={reunion.welcomeDescription?.trim() ? reunion.welcomeDescription : defaultWelcomeDescription(reunion.name, reunion.registrationsOpen)}
              className="text-muted-foreground text-lg mb-8"
            />
            {reunion.welcomeDescription?.trim() && !reunion.registrationsOpen && (
              <p className="text-muted-foreground text-lg -mt-5 mb-8">Registration is currently closed.</p>
            )}
            <HotelBlock content={reunion} />

            {reunion.registrationsOpen ? (
              <Link href={eventCodePath(reunion.code, "/register")} className="block w-full">
                <Button className="w-full rounded-2xl py-8 text-xl font-bold shadow-md hover:-translate-y-1 transition-all group">
                  <Edit3 className="mr-3 w-6 h-6 group-hover:rotate-12 transition-transform" />
                  Register My Household
                </Button>
              </Link>
            ) : (
              <Button disabled className="w-full rounded-2xl py-8 text-xl font-bold bg-muted text-muted-foreground">
                Registration Closed
              </Button>
            )}
          </div>

          <div id="payments-section" className="scroll-mt-4">
            <button
              type="button"
              onClick={() => setShowPayments((v) => !v)}
              aria-expanded={showPayments}
              aria-controls="payments-content"
              className="w-full flex items-center justify-between bg-card border shadow-sm rounded-3xl px-8 py-5 font-serif text-xl font-bold hover:bg-muted/50 transition-colors"
            >
              <span>{showPayments ? "Hide" : "Show"} Payments and Contributions</span>
              <ChevronDown className={`w-5 h-5 transition-transform ${showPayments ? "rotate-180" : ""}`} />
            </button>

            {showPayments && (
              <div id="payments-content" className="flex flex-col gap-6 mt-6 animate-in fade-in slide-in-from-top-2 duration-300">
                <div className="bg-muted/50 border rounded-3xl p-6">
                  <h3 className="font-bold text-sm uppercase tracking-widest text-muted-foreground mb-6">Payment Info</h3>
                  {!hasListedFees && myPendingChipIns.length === 0 && myElections.length === 0 ? (
                    <p className="text-foreground font-medium">This reunion is free to attend!</p>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {/* Pending standalone chip-ins — always shown when present, regardless of
                          whether the member also has registrations. A paid registration can
                          coexist with a pending chip-in. */}
                      {myPendingChipIns.length > 0 && (
                        <>
                          {myPendingChipIns.map((c) => (
                            <div key={c.id} className="pb-4 border-b">
                               <div className="flex items-center justify-between gap-3 mb-3">
                                 <span className="text-muted-foreground text-sm">
                                   Fund chip-in — {format(new Date(c.createdAt), "MMM d, yyyy")}
                                 </span>
                                 <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
                                   Pending
                                 </span>
                               </div>
                              <div className="flex justify-between items-baseline gap-3">
                                <span className="font-bold">Chip-in amount</span>
                                 <span className="font-bold tabular-nums text-red-600 dark:text-red-400">{money(Math.round((c.amount) * 100))}</span>
                              </div>
                            </div>
                          ))}
                        </>
                      )}
                      {myActiveRegistrations.map((reg) => {
                        const applicableFees = reunion.fees.filter((fee) =>
                          feeApplies(fee, reg.selectedFeeIds ?? []),
                        );
                        const flatFees = applicableFees.filter((f) => f.chargeType === "flat");
                        return (
                          <div key={reg.id} className="pb-4 border-b">
                            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                              <span className="text-muted-foreground text-sm">
                                {reg.branchName} registration ({reg.attendeeCount}{" "}
                                {reg.attendeeCount === 1 ? "attendee" : "attendees"})
                              </span>
                              <span
                                className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${
                                  reg.paymentStatus === "paid"
                                    ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                                    : reg.paymentStatus === "waived"
                                      ? "bg-muted text-muted-foreground"
                                      : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                                }`}
                              >
                                {reg.paymentStatus}
                              </span>
                              {reunion.allowRegistrantEdits && (
                                <Button asChild variant="outline" size="sm" className="rounded-xl w-full sm:w-auto">
                                  <Link
                                    href={eventCodePath(reunion.code, `/register/edit/${reg.id}`)}
                                    data-testid={`button-edit-registration-${reg.id}`}
                                    aria-label={`Edit Registration for ${reg.branchName}`}
                                  >
                                    <Edit3 className="mr-2 h-4 w-4" aria-hidden />
                                    Edit Registration
                                  </Link>
                                </Button>
                              )}
                            </div>
                            <div className="flex flex-col gap-3">
                              {reg.attendees.map((attendee, i) => (
                                <div key={i}>
                                  <div className="flex justify-between items-baseline gap-3">
                                    <span className="font-bold text-foreground">
                                      {attendee.name}
                                      {attendee.includeDinner === false && (
                                        <span className="ml-2 text-xs text-muted-foreground">no dinner</span>
                                      )}
                                      {attendee.age != null && (
                                        <span className="ml-1.5 text-xs font-medium text-muted-foreground">
                                          age {attendee.age}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  <AttendeeFeeBreakdown fees={reunion.fees} attendee={attendee} selectedFeeIds={reg.selectedFeeIds ?? []} />
                                </div>
                              ))}
                              {flatFees.map((fee) => (
                                <div key={fee.id} className="flex justify-between items-baseline gap-3">
                                  <span className="text-foreground">{fee.label} <span className="text-xs text-muted-foreground">flat</span></span>
                                  <span className="font-bold tabular-nums">{money(Math.round(fee.amount * 100))}</span>
                                </div>
                              ))}
                              <div className="flex justify-between items-baseline gap-3 pt-2 border-t">
                                <span className="font-medium text-muted-foreground">Registration total</span>
                                 <span
                                   className={`font-bold tabular-nums ${
                                     reg.paymentStatus === "pending"
                                       ? "text-red-600 dark:text-red-400"
                                       : reg.paymentStatus === "paid"
                                         ? "text-green-600 dark:text-green-400"
                                         : "text-muted-foreground"
                                   }`}
                                 >
                                  {money(reg.ledger ? reg.ledger.chargeCents : Math.round(computeTotal(reunion.fees, reg.attendees, reg.selectedFeeIds ?? [], reg.addOns ?? []) * 100))}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {(myActiveRegistrations.length > 0 || myPendingChipIns.length > 0 || myElections.length > 0) && (
                        <div className="flex flex-col gap-2 pb-4 border-b">
                          {myBalance.branchFeeCents > 0 && (
                            <div className="flex justify-between items-baseline gap-3">
                              <span className="font-medium text-muted-foreground">Sibling fee still due</span>
                              <span className="font-bold tabular-nums">{money(myBalance.branchFeeCents)}</span>
                            </div>
                          )}
                          {myContributionsTotal > 0 && (
                            <>
                              <div className="flex justify-between items-baseline gap-3">
                                <span className="font-medium text-muted-foreground">Registrations</span>
                                <span className="font-bold tabular-nums">{money(Math.round((myAccountTotal) * 100))}</span>
                              </div>
                              <div className="flex justify-between items-baseline gap-3">
                                <span className="font-medium text-muted-foreground">Fund contributions</span>
                                <span className="font-bold tabular-nums">{money(Math.round((myContributionsTotal) * 100))}</span>
                              </div>
                            </>
                          )}
                          <div className="flex justify-between items-baseline gap-3">
                            <span className="font-bold">Amount still due</span>
                            <span
                              className={`font-serif text-xl font-bold tabular-nums ${
                                myOutstandingTotal > 0
                                  ? "text-red-600 dark:text-red-400"
                                  : "text-green-600 dark:text-green-400"
                              }`}
                            >
                              {money(myOutstandingCents)}
                            </span>
                          </div>
                        </div>
                      )}
                      {hasListedFees && (
                        <div className="pb-4 border-b">
                          {myRegistration && (
                            <button
                              type="button"
                              onClick={() => setShowAllFees((v) => !v)}
                              aria-expanded={showAllFees}
                              className="flex items-center gap-1.5 text-sm font-bold text-primary hover:underline"
                            >
                              {showAllFees ? "Hide" : "Show"} all fees
                              <ChevronDown className={`w-4 h-4 transition-transform ${showAllFees ? "rotate-180" : ""}`} />
                            </button>
                          )}
                          {(!myRegistration || showAllFees) && (
                            <div className={`flex flex-col gap-3 ${myRegistration ? "mt-4" : ""}`}>
                              {reunion.fees.map((fee) => (
                                <div key={fee.id} className="flex justify-between items-start gap-3">
                                  <span className="text-muted-foreground">
                                    {fee.label}
                                    {fee.isOptional && (
                                      <span className="ml-1 text-xs text-muted-foreground/70">(optional)</span>
                                    )}
                                    <span className="block text-xs text-muted-foreground/70">
                                      {fee.isAddOn ? addOnPriceRange(fee) : describeFee(fee)}
                                    </span>
                                  </span>
                                </div>
                              ))}
                              {branchRates.map(rate => (
                                <div key={`branch-${rate.amountCents}`} className="text-muted-foreground break-words">
                                  {rate.label}
                                  <span className="block text-xs text-muted-foreground/70">
                                    {money(rate.amountCents)} per branch{rate.branches && ` · ${rate.branches}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {/* Payment handle — shown whenever the member owes anything
                          (has fees to pay or has pending standalone chip-ins). */}
                      {(reunion.fees.length > 0 || myPendingChipIns.length > 0 || payableBranchFees.length > 0) && (
                        <>
                          {reunion.paymentRecipient?.status === "approved" ? (
                            <>
                              {(reunion.paymentRecipient.paymentHandle || reunion.paymentRecipient.paymentUrl) && (
                                <div className="rounded-2xl border bg-background p-4 space-y-3" data-testid="cashapp-recipient-card">
                                  <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-widest text-muted-foreground">
                                    <Wallet className="w-3.5 h-3.5" /> {reunion.paymentRecipient.cashAppTag ? "Send with Cash App" : "Send payment"}
                                  </div>
                                  {reunion.paymentRecipient.paymentHandle && (
                                    <div>
                                      <span className="text-muted-foreground text-sm block mb-1">
                                        {reunion.paymentRecipient.cashAppTag ? "Cash App $Cashtag" : "Send payments to"}
                                      </span>
                                      <div className="font-mono bg-muted/60 border px-3 py-2 rounded-lg font-bold break-all">
                                        {reunion.paymentRecipient.paymentHandle}
                                      </div>
                                    </div>
                                  )}
                                  {reunion.paymentRecipient.paymentUrl && (
                                    <a href={reunion.paymentRecipient.paymentUrl} target="_blank" rel="noopener noreferrer" className="text-primary font-bold text-sm hover:underline flex items-center">
                                      {reunion.paymentRecipient.cashAppTag ? "Open Cash App" : "Pay Online"} <ArrowRight className="ml-1 w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              )}
                              {reunion.paymentRecipient.zelleContact && (
                                <ZelleRecipientCard
                                  name={reunion.paymentRecipient.zelleRecipientName}
                                  contact={reunion.paymentRecipient.zelleContact}
                                  compact
                                />
                              )}
                              {approvedInstructions(reunion.paymentRecipient) && (
                                <SpecialInstructionsNote text={approvedInstructions(reunion.paymentRecipient)!} compact />
                              )}
                            </>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              Online payment (including Cash App and Zelle) is not configured for this reunion yet. Your organizers will share payment instructions.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {isSignedIn && myElections.map((e) => <BranchFeeCard key={e.id} election={e} reunionId={reunion.id} />)}

                {isSignedIn && (myBalance.canSubmitPayment || payableBranchFees.length > 0) && (
                  <SubmitPayment
                    key={payableBranchFees.map((f) => `${f.electionId}:${f.amountCents}`).join(",")}
                    reunionId={reunion.id}
                    branchFees={payableBranchFees}
                    registrations={myUnpaidRegistrations.map((r) => ({
                      id: r.id,
                      label: `Branch - ${r.branchName} (${r.attendeeCount} ${r.attendeeCount === 1 ? "attendee" : "attendees"})`,
                      // A registration's line includes any fund chip-in pledged with it,
                      // so selecting it pays both together.
                      amount: remainingFor(r),
                    }))}
                    chipIns={myPendingChipIns.map((c) => ({
                      id: c.id,
                      label: `Fund chip-in — ${format(new Date(c.createdAt), "MMM d, yyyy")}`,
                      amount: c.amount,
                    }))}
                    cashAppAvailable={!!reunion.paymentRecipient?.cashAppTag}
                    instructions={approvedInstructions(reunion.paymentRecipient)}
                    zelle={
                      reunion.paymentRecipient?.status === "approved" &&
                      reunion.paymentRecipient.zelleContact
                        ? { name: reunion.paymentRecipient.zelleRecipientName ?? null, contact: reunion.paymentRecipient.zelleContact }
                        : null
                    }
                    checkPayee={reunion.checkPayee ?? null}
                  />
                )}

                {isSignedIn && (
                  <div className="bg-card border shadow-sm rounded-3xl p-8">
                    <div className="flex items-center gap-3 mb-6">
                      <div className="bg-rose-100 text-rose-500 w-10 h-10 rounded-full flex items-center justify-center shrink-0">
                        <History className="w-5 h-5" />
                      </div>
                      <h2 className="font-serif text-2xl font-bold">My Contributions</h2>
                    </div>

                    {!myContributionsData ? (
                      <div className="space-y-3">
                        <div className="h-12 bg-muted rounded-2xl animate-pulse" />
                        <div className="h-12 bg-muted rounded-2xl animate-pulse" />
                      </div>
                    ) : myContributionsData.contributions.length === 0 ? (
                      <div className="text-center py-8 text-muted-foreground">
                        <Heart className="w-10 h-10 mx-auto mb-3 opacity-30" />
                        <p className="font-medium">You haven't contributed to the fund yet.</p>
                        <p className="text-sm mt-1">Use the "{reunion.fundButtonLabel || "Chip in to Fund"}" button to make your first contribution.</p>
                      </div>
                    ) : (
                      <div className="divide-y">
                        {myContributionsData.contributions.map((contribution) => (
                          <div key={contribution.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                            <div>
                              <p className="font-semibold text-foreground">
                                {contribution.contributorName ?? "Anonymous"}
                              </p>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {format(new Date(contribution.createdAt), "MMM d, yyyy")}
                              </p>
                            </div>
                            <span className="flex items-center gap-2">
                              <span
                                className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${
                                  contribution.paymentStatus === "paid"
                                    ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                                    : contribution.paymentStatus === "waived"
                                      ? "bg-muted text-muted-foreground"
                                      : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
                                }`}
                              >
                                {contribution.paymentStatus}
                              </span>
                              <span
                                className={`font-bold text-lg ${
                                  contribution.paymentStatus === "paid"
                                    ? "text-green-600 dark:text-green-400"
                                    : contribution.paymentStatus === "waived"
                                      ? "text-muted-foreground"
                                      : "text-red-600 dark:text-red-400"
                                }`}
                              >
                                {money(Math.round((contribution.amount) * 100))}
                              </span>
                            </span>
                          </div>
                        ))}
                        <div className="flex justify-between items-center pt-4 mt-1">
                          <span className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Total recorded</span>
                          <span className="font-bold text-xl text-foreground">
                            ${myContributionsData.contributions.reduce((sum, c) => sum + c.amount, 0)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <HubCard
              href={eventCodePath(reunion.code, "/schedule")}
              imageUrl={reunion.scheduleCardImageUrl}
              defaultClassName="bg-secondary/10 border-secondary/20 hover:bg-secondary/20"
              iconClassName="bg-secondary text-secondary-foreground"
              linkClassName="text-secondary"
              icon={<CalendarDays className="w-6 h-6" />}
              title="Schedule"
              description="View the full itinerary and locations for all events."
              linkLabel="View Itinerary"
            />
            <HubCard
              href={eventCodePath(reunion.code, "/announcements")}
              imageUrl={reunion.announcementsCardImageUrl}
              defaultClassName="bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-900/30 hover:bg-amber-100 dark:hover:bg-amber-900/20"
              iconClassName="bg-amber-500 text-white"
              linkClassName="text-amber-700 dark:text-amber-500"
              icon={<Users className="w-6 h-6" />}
              title="Announcements"
              description="Read updates and important news from the organizers."
              linkLabel="Read News"
            />
            <HubCard
              href={eventCodePath(reunion.code, "/polls")}
              imageUrl={reunion.pollsCardImageUrl}
              defaultClassName="bg-primary/5 border-primary/20 hover:bg-primary/10"
              iconClassName="bg-primary text-primary-foreground"
              linkClassName="text-primary"
              icon={<Vote className="w-6 h-6" />}
              title="Family Vote"
              description="Weigh in on family decisions — polls open to checked-in members."
              linkLabel="See Polls"
            />
            <HubCard
              href={eventCodePath(reunion.code, "/activities")}
              className="text-white [&_p]:text-white/90"
              defaultClassName="bg-gradient-to-br from-[#66A3BF] via-[#5895B1] to-[#447F9B] border-[#4F8DA9] hover:from-[#70ACC6] hover:via-[#62A0BA] hover:to-[#4D89A4]"
              iconClassName="bg-white/20 text-white border border-white/30"
              linkClassName="text-white"
              icon={<ClipboardList className="w-6 h-6" />}
              title="Activities"
              description="Things to do in the area while you are in town."
              linkLabel="See Things to Do"
            />
            {graduateQ.data?.visible && (
              <HubCard
                href={eventCodePath(reunion.code, "/graduate-dollars")}
                className="text-[#F4EFE3] [&_p]:text-[#F4EFE3]/85"
                defaultClassName="bg-[#0F3B5C] border-[#0F3B5C] hover:bg-[#164A70]"
                iconClassName="bg-[#D9A441] text-[#1E2A33]"
                linkClassName="text-[#D9A441]"
                icon={<GraduationCap className="w-6 h-6" />}
                title="Graduate Dollars"
                description={graduateQ.data.open ? "Scholarship support for relatives in school. Applications are open." : "Scholarship support for relatives pursuing education."}
                linkLabel={graduateQ.data.open ? "Apply" : "Learn More"}
              />
            )}
          </div>
        </div>

        <div className="lg:col-span-1">
          <div className="bg-muted/50 border rounded-3xl p-6 sticky top-24">
            <div>
              <Link href="/dashboard" className="flex items-center text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
                <Home className="w-4 h-4 mr-2" /> Back to Dashboard
              </Link>
            </div>
            
            {isSignedIn && (
              <div className="mt-6 pt-6 border-t">
                <Dialog open={isSponsorDialogOpen} onOpenChange={setIsSponsorDialogOpen}>
                  <DialogTrigger asChild>
                    <Button className="w-full h-auto min-h-10 text-[1.75rem] leading-snug whitespace-normal break-words rounded-xl bg-gradient-to-r from-orange-800 to-orange-600 text-white border border-orange-700 hover:from-orange-900 hover:to-orange-700 hover:text-white">
                      <Heart className="w-4 h-4 mr-2 shrink-0" /> {reunion.fundButtonLabel || "Chip in to Fund"}
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="rounded-3xl p-6 sm:p-8 max-w-md">
                    {showThankYou ? (
                      <div className="text-center py-8">
                        <div className="bg-rose-100 text-rose-500 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
                          <Heart className="w-8 h-8 fill-current" />
                        </div>
                        <h2 className="font-serif text-3xl font-bold mb-2">Thank You!</h2>
                        <p className="text-muted-foreground">Your generous contribution has been recorded. It will help make the reunion special for everyone.</p>
                      </div>
                    ) : (
                      <>
                        <DialogHeader>
                          <DialogTitle className="font-serif text-2xl break-words">{reunion.fundName || "Sponsorship Fund"}</DialogTitle>
                          <DialogDescription className="whitespace-pre-wrap break-words">
                            {reunion.fundDescription || "Help cover costs for family members who need a little assistance."}{"\n"}Your contribution amount is kept private from other members.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4 py-4">
                          <div className="space-y-2">
                            <Label htmlFor="amount">Amount ($)</Label>
                            <Input
                              id="amount"
                              type="number"
                              min="1"
                              placeholder="50"
                              value={contributionAmount}
                              onChange={(e) => setContributionAmount(e.target.value)}
                              className="rounded-xl"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="name">Display Name (Optional)</Label>
                            <Input
                              id="name"
                              placeholder="e.g. The Smith Family"
                              value={contributorName}
                              onChange={(e) => setContributorName(e.target.value)}
                              className="rounded-xl"
                            />
                            <p className="text-xs text-muted-foreground">Leave blank to use your name.</p>
                          </div>
                          {createContribution.isError && (
                            <p className="text-sm text-destructive font-medium">{(createContribution.error as any)?.error || "Failed to submit contribution."}</p>
                          )}
                        </div>
                        <Button 
                          className="w-full rounded-full py-6 text-lg font-bold" 
                          onClick={handleContribute}
                          disabled={!contributionAmount || createContribution.isPending}
                        >
                          {createContribution.isPending ? "Submitting..." : "Contribute"}
                        </Button>
                      </>
                    )}
                  </DialogContent>
                </Dialog>
              </div>
            )}
          </div>
        </div>
      </div>

      <p className="text-center text-sm text-muted-foreground">
        Event Code: <span className="font-mono font-bold tracking-widest">{reunion.code}</span>
      </p>
    </div>
  );
}

/**
 * A hub navigation card. When a custom background image is set, it renders as
 * a cover image with a dark scrim and white text (mirroring the hero); with no
 * image it keeps its default tinted look.
 */
function HubCard({
  href,
  imageUrl,
  className = "",
  defaultClassName,
  iconClassName,
  linkClassName,
  icon,
  title,
  description,
  linkLabel,
}: {
  href: string;
  imageUrl?: string | null;
  className?: string;
  defaultClassName: string;
  iconClassName: string;
  linkClassName: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  linkLabel: string;
}) {
  const hasImage = !!imageUrl;
  return (
    <Link
      href={href}
      className={`relative overflow-hidden border rounded-3xl p-8 flex flex-col items-start transition-colors group ${
        hasImage ? "border-black/20 text-white" : defaultClassName
      } ${className}`}
    >
      {hasImage && (
        <>
          <img
            src={`${import.meta.env.BASE_URL}api/storage${imageUrl}`}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover pointer-events-none group-hover:scale-105 transition-transform duration-500"
          />
          {/* Dark scrim so card text stays readable over any image */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/50 to-black/30 pointer-events-none" />
        </>
      )}
      <div className="relative z-10 flex flex-col items-start h-full w-full">
        <div
          className={`w-12 h-12 rounded-full flex items-center justify-center mb-6 group-hover:scale-110 transition-transform ${
            hasImage ? "bg-white/20 backdrop-blur-sm text-white border border-white/30" : iconClassName
          }`}
        >
          {icon}
        </div>
        <h3 className={`font-serif text-2xl font-bold mb-2 ${hasImage ? "drop-shadow-md" : ""}`}>{title}</h3>
        <p className={`mb-4 ${hasImage ? "text-white/85 drop-shadow" : "text-muted-foreground"}`}>{description}</p>
        <span className={`mt-auto font-bold flex items-center ${hasImage ? "text-white drop-shadow" : linkClassName}`}>
          {linkLabel} <ArrowRight className="ml-2 w-4 h-4 group-hover:translate-x-1 transition-transform" />
        </span>
      </div>
    </Link>
  );
}
