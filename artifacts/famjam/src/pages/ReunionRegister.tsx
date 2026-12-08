import { useState, useMemo, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { invalidateRegistrationTotals } from "../components/payments/money";
import { useGetReunionByCode, getGetReunionByCodeQueryKey, useCreateRegistration, useUpdateRegistration, useGetRegistration, getGetRegistrationQueryKey, useListBranchFeeOptions, getListBranchFeeOptionsQueryKey, useElectBranchFee, getListMyBranchFeeElectionsQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { ArrowLeft, Plus, Trash2, Users, Heart } from "lucide-react";
import { BranchFeeQuestion, branchFeeOptionFor, type FeeChoice } from "../components/payments/BranchFeeQuestion";
import { errorMessage } from "../components/payments/LedgerPanel";
import { money } from "../components/payments/money";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "../components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { Skeleton } from "../components/ui/skeleton";
import { Checkbox } from "../components/ui/checkbox";
import { useToast } from "../hooks/use-toast";
import { eventCodePath } from "../lib/eventCode";
import { computeTotal, computeFeeAmount, feeApplies, describeFee, isDinnerFee, isConfiguredDinner, isAddOnFee } from "../lib/fees";
import { AddOnPicker } from "../components/AddOnPicker";
import { addOnProblems, aggregatePurchases, buildPurchases, offeredAddOns, picksFromPurchases, picksToSelections, seedPicks, type AddOnPicks } from "../lib/addOns";
import type { AddOnPurchase } from "@workspace/api-client-react";
import { AttendeeFeeBreakdown } from "../components/AttendeeFeeBreakdown";
import { configuredDinnerSelection, defaultDinnerIds, hydrateDinnerIds, offeredDinners } from "../lib/dinnerChoices";
import { registrationPricingReady } from "../lib/registrationReadiness";
import { SpecialInstructionsNote, approvedInstructions } from "../components/payments/SpecialInstructionsNote";


const formSchema = z.object({
  branchName: z.string().min(1, "Please select your family branch"),
  attendees: z.array(z.object({
    id: z.number().optional(),
    /** This attendee's actual dinner selections, one entry per chosen dinner fee. */
    dinnerFeeIds: z.array(z.number()).optional(),
    name: z.string().trim().min(1, "Name is required"),
    /** feeId -> groupId -> valueId for generic add-ons; presence = selected. */
    addOnPicks: z.record(z.string(), z.record(z.string(), z.string())).default({}),
    dietaryRestrictions: z.string().optional(),
    age: z.preprocess((value) => value == null || String(value).trim() === "" ? undefined : value,
      z.coerce.number({ invalid_type_error: "Enter an age" }).int().min(0, "Enter a valid age").max(120, "Enter a valid age")),
    includeDinner: z.boolean(),
  })).min(1, "Add at least one attendee"),
  sponsorshipContribution: z.coerce.number().int().min(0).optional(),
});

export function ReunionRegister({ params }: { params: { code: string; editId?: string } }) {
  const code = params.code?.toUpperCase();
  const editId = params.editId ? parseInt(params.editId, 10) : null;
  const isEdit = editId != null && !isNaN(editId);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: reunion, isLoading } = useGetReunionByCode(code, {
    query: {  enabled: !!code, retry: false , queryKey: getGetReunionByCodeQueryKey(code) }
  });

  const { data: existingReg, isLoading: isLoadingExisting } = useGetRegistration(editId ?? 0, {
    query: { enabled: isEdit, retry: false, queryKey: getGetRegistrationQueryKey(editId ?? 0) }
  });

  const registerMutation = useCreateRegistration();
  const updateMutation = useUpdateRegistration();

  const [householdSelectedFeeIds, setSelectedFeeIds] = useState<number[]>([]);
  const [householdPicks, setHouseholdPicks] = useState<AddOnPicks>({});
  const [showAddOnErrors, setShowAddOnErrors] = useState(false);
  const [addOnErrors, setAddOnErrors] = useState<string[]>([]);
  // Branch special fee: asked right after the branch, before attendees.
  const [feeChoice, setFeeChoice] = useState<FeeChoice>(null);
  const [feeOnly, setFeeOnly] = useState(false);
  // Visible inline error (toasts alone can go unseen). `hubLink` when a fee choice was saved.
  const [flowError, setFlowError] = useState<{ title: string; detail: string; hubLink?: boolean } | null>(null);
  const electedThisSession = useRef<string | null>(null);
  const electFee = useElectBranchFee();
  const reunionIdForFees = reunion?.id ?? 0;
  const { data: feeOptionsData, refetch: refetchFeeOptions } = useListBranchFeeOptions(reunionIdForFees, {
    query: { enabled: !!reunion, queryKey: getListBranchFeeOptionsQueryKey(reunionIdForFees) },
  });

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      branchName: "",
      attendees: [{ name: "", dietaryRestrictions: "", age: undefined as unknown as number, includeDinner: true, addOnPicks: {} }],
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "attendees",
  });

  // Prefill the form when editing an existing registration
  useEffect(() => {
    if (!isEdit || !existingReg || !reunion) return;
    const saved = existingReg.selectedFeeIds ?? [];
    const hasDinner = reunion.fees.some(isDinnerFee);
    form.reset({
      branchName: existingReg.branchName,
      attendees: existingReg.attendees.map((a) => {
        const picked = hydrateDinnerIds(reunion.fees, saved, a as { includeDinner?: boolean | null; dinnerFeeIds?: number[] | null });
        return {
        id: a.id,
        dinnerFeeIds: picked,
        name: a.name,
        // Saved purchases come back as-is; current mandatory items are added and shown before saving.
        addOnPicks: seedPicks(reunion.fees, "attendee", picksFromPurchases(a.addOns)),
        dietaryRestrictions: a.dietaryRestrictions ?? "",
        age: (a.age ?? undefined) as unknown as number,
        // Like shirts: never opt a saved-out attendee into dinner by opening Edit.
        includeDinner: hasDinner ? picked.length > 0 : a.includeDinner ?? true,
        };
      }),
    });
    setSelectedFeeIds(existingReg.selectedFeeIds ?? []);
    setHouseholdPicks(seedPicks(reunion.fees, "household", picksFromPurchases(existingReg.addOns)));
  }, [isEdit, existingReg, reunion?.id, form]);

  // New registration: the first attendee starts with every visible dinner selected.
  const seededDinners = useRef(false);
  useEffect(() => {
    if (isEdit || !reunion || seededDinners.current) return;
    seededDinners.current = true;
    const ids = defaultDinnerIds(reunion.fees);
    form.setValue("attendees.0.dinnerFeeIds", ids);
    form.setValue("attendees.0.addOnPicks", seedPicks(reunion.fees, "attendee"));
    setHouseholdPicks(seedPicks(reunion.fees, "household"));
    if (reunion.fees.some(isDinnerFee)) form.setValue("attendees.0.includeDinner", ids.length > 0);
  }, [isEdit, reunion?.id, form]);

  const watchBranch = form.watch("branchName");
  const feeOption = branchFeeOptionFor(reunion?.branches ?? [], feeOptionsData?.options ?? [], watchBranch);
  const asksFee = feeOption?.state === "available";
  const electingFee = asksFee && feeChoice === "yes";
  const feeOnlyMode = electingFee && feeOnly && !isEdit;
  // Attendee details appear once the branch is chosen and any fee question is answered.
  // Editing: the saved branch is already chosen, so the optional fee question never gates the form.
  const showAttendees = !!watchBranch && (isEdit || !asksFee || feeChoice !== null) && !feeOnlyMode;
  const feeCents = electingFee ? feeOption!.amountCents : 0;
  const changeBranch = (name: string) => {
    // A different branch discards the stale fee answer and re-checks live status.
    setFeeChoice(null);
    setFeeOnly(false);
    setFlowError(null);
    void refetchFeeOptions();
    return name;
  };
  const watchAttendees = form.watch("attendees");
  const watchSponsorshipContribution = form.watch("sponsorshipContribution");
  const pricingReady = registrationPricingReady(watchAttendees, watchSponsorshipContribution);
  const pendingPriceMessage = "Enter each attendee's name and valid age to calculate your total.";

  // Live totals: parse ages defensively since inputs emit strings before submit.
  // React Hook Form can mutate the watched array in place. Derive ages on
  // every render rather than memoizing on that array's identity.
  const hasDinnerFees = (reunion?.fees ?? []).some(isDinnerFee);
  const catalog = reunion?.fees ?? [];
  const savedAttendeeAddOns = (id?: number): AddOnPurchase[] =>
    (isEdit && id != null ? existingReg?.attendees.find((x) => x.id === id)?.addOns : null) ?? [];
  const savedHouseholdAddOns: AddOnPurchase[] = (isEdit ? existingReg?.addOns : null) ?? [];
  const householdPurchases = buildPurchases(catalog, householdPicks, savedHouseholdAddOns);
  const feeAttendees = watchAttendees.map((a) => {
    const n = Number(a?.age);
    const ids = a?.dinnerFeeIds ?? [];
    return {
      age: a?.age == null || (a.age as unknown) === "" || Number.isNaN(n) ? null : n,
      includeDinner: hasDinnerFees ? ids.length > 0 : a?.includeDinner !== false,
      dinnerFeeIds: hasDinnerFees ? ids : null,
      addOns: buildPurchases(catalog, (a?.addOnPicks ?? {}) as AddOnPicks, savedAttendeeAddOns(a?.id)),
    };
  });

  const fees = reunion?.fees ?? [];
  const optionalFees = useMemo(() => fees.filter((f) => f.isOptional && !isAddOnFee(f) && !isConfiguredDinner(f)), [fees]);
  const canManageDinner = isEdit && (existingReg as { canManageDinner?: boolean } | undefined)?.canManageDinner === true;
  const newDinnerIds = defaultDinnerIds(fees);
  const savedHouseholdIds = isEdit ? existingReg?.selectedFeeIds ?? [] : [];
  const householdOffered = offeredAddOns(fees, "household").length > 0 || savedHouseholdAddOns.length > 0;
  const selectedFeeIds = [
    ...householdSelectedFeeIds.filter(id => !fees.some(f => f.id === id && (isConfiguredDinner(f) || isAddOnFee(f)))),
    // Saved configured dinners stay (even hidden); add any an attendee now picks.
    ...configuredDinnerSelection(fees, savedHouseholdIds, watchAttendees.map(a => a.dinnerFeeIds ?? [])),
  ];
  const dinnerOffersFor = (index: number) =>
    offeredDinners(fees, householdSelectedFeeIds, watchAttendees[index]?.dinnerFeeIds ?? []);
  const anyDinnerOffered = watchAttendees.some((_, i) => dinnerOffersFor(i).length > 0);
  const hasMandatoryDinner = fees.some(f => f.dinnerMode === "mandatory" && watchAttendees.some((_, i) => dinnerOffersFor(i).some(o => o.id === f.id)));
  const toggleDinner = (index: number, feeId: number, on: boolean) => {
    const cur = form.getValues(`attendees.${index}.dinnerFeeIds`) ?? [];
    const next = on ? [...new Set([...cur, feeId])] : cur.filter(id => id !== feeId);
    form.setValue(`attendees.${index}.dinnerFeeIds`, next, { shouldDirty: true });
    form.setValue(`attendees.${index}.includeDinner`, next.length > 0, { shouldDirty: true });
  };
  const dinnerPayload = (a: { dinnerFeeIds?: number[]; includeDinner: boolean }) =>
    hasDinnerFees ? { dinnerFeeIds: a.dinnerFeeIds ?? [], includeDinner: (a.dinnerFeeIds ?? []).length > 0 } : { includeDinner: a.includeDinner };
  const feeLines = useMemo(
    () =>
      (pricingReady ? fees : [])
        .filter((f) => !isAddOnFee(f) && feeApplies(f, selectedFeeIds))
        .map((f) => ({ id: String(f.id), label: f.label, amount: computeFeeAmount(f, feeAttendees) }))
        .filter((line) => line.amount > 0)
        .concat((pricingReady ? aggregatePurchases([...feeAttendees.flatMap((a) => a.addOns), ...householdPurchases]) : []).map((r) => ({
          id: `addon-${r.label}-${r.variation}`,
          label: `${r.label}${r.variation ? ` (${r.variation})` : ""}${r.quantity > 1 ? ` x${r.quantity}` : ""}`,
          amount: r.totalCents / 100,
        }))),
    [fees, selectedFeeIds, feeAttendees, pricingReady, householdPurchases],
  );
  const totalCost = useMemo(
    () => {
      if (!pricingReady) return null;
      const baseTotal = reunion ? computeTotal(fees, feeAttendees, selectedFeeIds, householdPurchases) : 0;
      const contribution = Number(watchSponsorshipContribution) || 0;
      return baseTotal + contribution;
    },
    [reunion, fees, feeAttendees, selectedFeeIds, householdPurchases, watchSponsorshipContribution, pricingReady],
  );

  const toggleFee = (feeId: number, checked: boolean) =>
    setSelectedFeeIds((prev) =>
      checked ? [...new Set([...prev, feeId])] : prev.filter((id) => id !== feeId),
    );

  const invalidateFees = () => {
    if (!reunion) return;
    queryClient.invalidateQueries({ queryKey: getListBranchFeeOptionsQueryKey(reunion.id) });
    queryClient.invalidateQueries({ queryKey: getListMyBranchFeeElectionsQueryKey(reunion.id) });
  };

  /** Elect the full fee first; a race (already paid / claimed / amount changed) stops the flow. */
  const electThen = (next: () => void) => {
    setFlowError(null);
    if (!reunion || !electingFee || !feeOption) return next();
    const label = feeOption.label;
    electFee.mutate(
      { reunionId: reunion.id, data: { branchId: feeOption.branchId, expectedAmountCents: feeOption.amountCents } },
      {
        onSuccess: () => {
          electedThisSession.current = label;
          invalidateFees();
          next();
        },
        onError: (err) => {
          setFeeChoice(null);
          setFeeOnly(false);
          void refetchFeeOptions();
          const detail = `${errorMessage(err)} Nothing was saved. Review the branch fee status above and choose again.`;
          setFlowError({ title: `The ${label} wasn't added`, detail });
          toast({ title: "Branch fee not added", description: detail, variant: "destructive" });
        },
      },
    );
  };

  const submitFeeOnly = () => {
    if (!reunion || !feeOnlyMode) return;
    if (!form.getValues("branchName")) {
      form.setError("branchName", { message: "Please select your family branch" });
      return;
    }
    electThen(() => {
      toast({ title: `${feeOption!.label} added`, description: "Report your payment from the reunion hub. No attendees were registered." });
      setLocation(`${eventCodePath(reunion.code)}?branchFee=1`);
    });
  };

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    if (!reunion) return;
    const problems = [
      ...values.attendees.flatMap((a, i) =>
        addOnProblems(reunion.fees, (a.addOnPicks ?? {}) as AddOnPicks, "attendee", savedAttendeeAddOns(a.id))
          .map((m) => `${a.name?.trim() || `Person ${i + 1}`}: ${m}`)),
      ...addOnProblems(reunion.fees, householdPicks, "household", savedHouseholdAddOns).map((m) => `Household: ${m}`),
    ];
    setAddOnErrors(problems);
    if (problems.length > 0) {
      setShowAddOnErrors(true);
      setFlowError({ title: "Finish your add-on choices", detail: problems.join(" ") });
      return;
    }
    if (asksFee && feeChoice === null && !isEdit) {
      setFlowError({ title: "One quick question", detail: `Let us know above if you'll pay the ${feeOption!.label}.` });
      return;
    }
    electThen(() => submitRegistration(values));
  };

  // The fee choice and the registration are saved separately (not atomic):
  // if the fee was chosen but the registration failed, say so plainly.
  const registrationFailure = (title: string, detail: string) =>
    electedThisSession.current
      ? {
          title,
          detail: `${detail} Your choice to pay the ${electedThisSession.current} WAS saved and is waiting in the reunion hub. Fix the problem and submit again; it won't be charged twice.`,
          hubLink: true,
        }
      : { title, detail: `${detail} Nothing was saved. Fix the problem and submit again.` };

  const submitRegistration = (values: z.infer<typeof formSchema>) => {
    if (!reunion) return;

    if (isEdit && editId != null) {
      updateMutation.mutate({
        id: editId,
        data: {
          branchName: values.branchName,
          selectedFeeIds,
          addOns: picksToSelections(householdPicks),
          attendees: values.attendees.map(({ addOnPicks, ...a }) => ({
            ...a,
            addOns: picksToSelections((addOnPicks ?? {}) as AddOnPicks),
            ...dinnerPayload(a),
            dietaryRestrictions: a.dietaryRestrictions || undefined
          }))
        }
      }, {
        onSuccess: () => {
          // Totals live in several caches (ledger, lists, reports, summary): refresh all of them.
          invalidateRegistrationTotals(queryClient, reunion.id, editId);
          toast({ title: "Registration updated", description: "Your changes have been saved." });
          setLocation(`/registrations/${editId}`);
        },
        onError: (err) => {
          const detail = errorMessage(err);
          setFlowError(registrationFailure("Changes not saved", detail));
          toast({ title: "Update failed", description: detail, variant: "destructive" });
        }
      });
      return;
    }

    registerMutation.mutate({
      data: {
        reunionId: reunion.id,
        branchName: values.branchName,
        selectedFeeIds,
        addOns: picksToSelections(householdPicks),
        sponsorshipContribution: values.sponsorshipContribution && values.sponsorshipContribution > 0 ? values.sponsorshipContribution : undefined,
        attendees: values.attendees.map(({ id: _id, addOnPicks, ...a }) => ({
          ...a,
          addOns: picksToSelections((addOnPicks ?? {}) as AddOnPicks),
          ...dinnerPayload(a),
          dietaryRestrictions: a.dietaryRestrictions || undefined
        }))
      }
    }, {
      onSuccess: (data) => {
        invalidateRegistrationTotals(queryClient, reunion.id, data.id);
        toast({ title: "Registration Successful!", description: "We can't wait to see you." });
        setLocation(`/registrations/${data.id}`);
      },
      onError: (err) => {
        const detail = errorMessage(err);
        setFlowError(registrationFailure("Registration not saved", detail));
        toast({ title: "Registration failed", description: detail, variant: "destructive" });
      }
    });
  };

  if (isLoading || (isEdit && isLoadingExisting)) {
    return (
      <div className="max-w-3xl mx-auto py-12">
        <Skeleton className="h-12 w-48 mb-8" />
        <Skeleton className="h-[600px] rounded-3xl" />
      </div>
    );
  }

  if (!reunion) {
    return (
      <div className="max-w-xl mx-auto py-20 text-center">
        <h1 className="font-serif text-4xl font-bold mb-4">Reunion Not Found</h1>
        <Button onClick={() => setLocation("/dashboard")} variant="outline" className="rounded-full">Back to Dashboard</Button>
      </div>
    );
  }

  if (isEdit && !existingReg) {
    return (
      <div className="max-w-xl mx-auto py-20 text-center">
        <h1 className="font-serif text-4xl font-bold mb-4">Registration Not Found</h1>
        <Button onClick={() => setLocation("/dashboard")} variant="outline" className="rounded-full">Back to Dashboard</Button>
      </div>
    );
  }

  if (!isEdit && !reunion.registrationsOpen) {
    return (
      <div className="max-w-xl mx-auto py-20 text-center">
        <div className="bg-primary/10 text-primary w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6">
          <Heart className="w-8 h-8" />
        </div>
        <h1 className="font-serif text-4xl font-bold mb-4">Registration is Closed</h1>
        <p className="text-lg text-muted-foreground mb-8">
          The organizer has closed registration for {reunion.name}. If you think this is a mistake or you still need to register, please reach out to them directly.
        </p>
        <Button onClick={() => setLocation(eventCodePath(reunion.code))} variant="outline" className="rounded-full">
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Hub
        </Button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto py-8">
      <Button 
        variant="ghost" 
        onClick={() => setLocation(eventCodePath(reunion.code))}
        className="mb-6 -ml-4 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="w-4 h-4 mr-2" /> Back to Hub
      </Button>

      <div className="mb-8">
        <div className="inline-block bg-primary/10 text-primary px-3 py-1 rounded-full text-xs font-bold uppercase tracking-widest mb-3">
          {reunion.name}
        </div>
        <h1 className="font-serif text-4xl md:text-5xl font-bold mb-3">{isEdit ? "Edit Registration" : "Register Your Household"}</h1>
        <p className="text-lg text-muted-foreground">{isEdit ? "Update the attendees, branch, or add-ons for this registration." : "Add everyone in your immediate household who is attending."}</p>
      </div>

      <div className="lg:hidden sticky top-2 z-30 mb-6">
        <div className="bg-primary text-primary-foreground rounded-2xl shadow-xl px-5 py-3 flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-sm font-medium">
            <Users className="w-4 h-4" />
            {feeOnlyMode ? "Fee only · 0 attendees" : `${watchAttendees.length} ${watchAttendees.length === 1 ? "attendee" : "attendees"}`}
          </span>
          <span className="flex items-baseline gap-2">
            <span className="text-xs font-bold uppercase tracking-widest text-primary-foreground/70">Total</span>
            <span className="font-serif text-2xl font-bold tabular-nums">{feeOnlyMode ? money(feeCents) : pricingReady ? (electingFee ? money(Math.round((totalCost ?? 0) * 100) + feeCents) : `$${totalCost}`) : "—"}</span>
          </span>
        </div>
        {!feeOnlyMode && !pricingReady && <p className="text-sm text-muted-foreground mt-2">{pendingPriceMessage}</p>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
              <div className="bg-card border shadow-sm p-6 md:p-8 rounded-3xl">
                <FormField
                  control={form.control}
                  name="branchName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-base font-bold">Which family branch are you in?</FormLabel>
                      <Select onValueChange={(v) => { if (v && v !== field.value) field.onChange(changeBranch(v)); }} value={field.value}>
                        <FormControl>
                          <SelectTrigger className="rounded-xl h-14 bg-muted/50 border-transparent focus:border-primary">
                            <SelectValue placeholder="Select a branch..." />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {reunion.branches.sort((a, b) => a.sortOrder - b.sortOrder).map(branch => (
                            <SelectItem key={branch.id} value={branch.name}>{branch.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {watchBranch && feeOption && (
                  <BranchFeeQuestion
                    option={feeOption}
                    choice={feeChoice}
                    onChoice={(c) => { setFeeChoice(c); if (c !== "yes") setFeeOnly(false); }}
                    feeOnly={feeOnly}
                    onFeeOnly={setFeeOnly}
                    allowFeeOnly={!isEdit}
                  />
                )}
              </div>

              {showAttendees && (<>
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-serif text-2xl font-bold">Attendees</h2>
                </div>

                {fields.map((field, index) => (
                  <div key={field.id} className="bg-card border shadow-sm p-6 rounded-3xl relative animate-in slide-in-from-bottom-4">
                    {fields.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute top-4 right-4 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-full"
                        onClick={() => remove(index)}
                      >
                        <Trash2 className="w-5 h-5" />
                      </Button>
                    )}
                    
                    <h3 className="font-bold text-sm uppercase tracking-widest text-muted-foreground mb-4">Person {index + 1}</h3>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <FormField
                        control={form.control}
                        name={`attendees.${index}.name`}
                        render={({ field: inputField }) => (
                          <FormItem className="md:col-span-2">
                            <FormLabel>Full Name</FormLabel>
                            <FormControl>
                              <Input placeholder="Jane Doe" className="rounded-xl bg-muted/50 border-transparent focus:border-primary" {...inputField} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      
                      
                      <FormField
                        control={form.control}
                        name={`attendees.${index}.age`}
                        render={({ field: inputField }) => (
                          <FormItem>
                            <FormLabel>Age</FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                min={0}
                                max={120}
                                placeholder="e.g. 34"
                                className="rounded-xl bg-muted/50 border-transparent focus:border-primary"
                                {...inputField}
                                value={inputField.value ?? ""}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name={`attendees.${index}.dietaryRestrictions`}
                        render={({ field: inputField }) => (
                          <FormItem className="md:col-span-2">
                            <FormLabel>Dietary Info (Optional)</FormLabel>
                            <FormControl>
                              <Input placeholder="e.g. Vegetarian, Peanut allergy" className="rounded-xl bg-muted/50 border-transparent focus:border-primary" {...inputField} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                    </div>
                    {offeredAddOns(fees, "attendee").length + savedAttendeeAddOns(watchAttendees[index]?.id).length > 0 && (
                      <div className="mt-5">
                        <div className="mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">Add-ons for {watchAttendees[index]?.name?.trim() || `Person ${index + 1}`}</div>
                        <AddOnPicker
                          fees={fees}
                          scope="attendee"
                          picks={(watchAttendees[index]?.addOnPicks ?? {}) as AddOnPicks}
                          onChange={(next) => form.setValue(`attendees.${index}.addOnPicks`, next as Record<string, Record<string, string>>, { shouldDirty: true })}
                          saved={savedAttendeeAddOns(watchAttendees[index]?.id)}
                          testIdPrefix={`attendee-${index}`}
                          showErrors={showAddOnErrors}
                        />
                      </div>
                    )}
                    <AttendeeFeeBreakdown
                      fees={fees}
                      attendee={feeAttendees[index]}
                      selectedFeeIds={selectedFeeIds}
                      ready={registrationPricingReady([watchAttendees[index]], 0)}
                    />
                  </div>
                ))}

              </div>

              {(optionalFees.length > 0 || householdOffered || anyDinnerOffered) && (
                <div className="bg-card border shadow-sm p-6 md:p-8 rounded-3xl space-y-4">
                  <div>
                    <h2 className="font-serif text-2xl font-bold">{hasMandatoryDinner ? "Add-ons" : "Optional Add-ons"}</h2>
                  </div>
                  <div className="space-y-3">
                    {optionalFees.map((fee) => (
                      <label
                        key={fee.id}
                        htmlFor={`fee-${fee.id}`}
                        className="flex items-start gap-3 p-4 rounded-2xl bg-muted/40 border border-transparent hover:border-primary/40 cursor-pointer transition-colors"
                      >
                        <Checkbox
                          id={`fee-${fee.id}`}
                          checked={selectedFeeIds.includes(fee.id)}
                          onCheckedChange={(v) => toggleFee(fee.id, v === true)}
                          className="mt-0.5"
                        />
                        <span className="flex-1">
                          <span className="font-bold block">{fee.label}</span>
                          <span className="text-sm text-muted-foreground">{describeFee(fee)}</span>
                        </span>
                        <span className="font-bold">${computeFeeAmount(fee, feeAttendees)}</span>
                      </label>
                    ))}
                    {fields.map((attendee, index) => {
                      const offers = dinnerOffersFor(index);
                      if (offers.length === 0) return null;
                      const picked = watchAttendees[index]?.dinnerFeeIds ?? [];
                      const age = feeAttendees[index]?.age ?? null;
                      return (
                        <div key={attendee.id} className="rounded-xl border p-3 space-y-2" data-testid={`dinner-choices-${index}`}>
                          <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                            Dinner · {watchAttendees[index]?.name?.trim() || `Person ${index + 1}`}
                          </div>
                          {offers.map((fee) => {
                            const on = picked.includes(fee.id);
                            const required = fee.dinnerMode === "mandatory";
                            const locked = required && !canManageDinner;
                            const cost = computeFeeAmount(fee, [{ age, includeDinner: true }]);
                            const domId = `include-dinner-${index}-${fee.id}`;
                            return (
                              <label key={fee.id} htmlFor={domId}
                                className={`flex items-center gap-3 p-2 rounded-lg transition-colors ${locked ? "cursor-not-allowed bg-muted/30" : "cursor-pointer hover:bg-muted/40"}`}>
                                <Checkbox id={domId} data-testid={offers.length === 1 ? `include-dinner-${index}` : domId}
                                  checked={on} disabled={locked}
                                  onCheckedChange={(v) => toggleDinner(index, fee.id, v === true)} />
                                <span className="flex-1 text-sm">
                                  <span className="font-bold">{fee.label}</span>
                                  {fee.dinnerMode === "hidden" && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Hidden · saved</span>}
                                  {required && (
                                    <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-primary">
                                      {canManageDinner ? "Required · organizer may exempt" : "Required"}
                                    </span>
                                  )}
                                </span>
                                <span className={`text-sm font-bold tabular-nums ${on ? "" : "line-through text-muted-foreground"}`}>
                                  {cost === 0 ? "Free" : `$${cost}`}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      );
                    })}
                    {householdOffered && (
                      <div className="rounded-xl border p-3 space-y-2" data-testid="household-addons">
                        <div className="text-xs font-bold uppercase tracking-widest text-muted-foreground">For the household · one each</div>
                        <AddOnPicker fees={fees} scope="household" picks={householdPicks} onChange={setHouseholdPicks}
                          saved={savedHouseholdAddOns} testIdPrefix="household" showErrors={showAddOnErrors} />
                      </div>
                    )}
                    {showAddOnErrors && addOnErrors.length > 0 && (
                      <ul className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive space-y-1" data-testid="addon-errors">
                        {addOnErrors.map((m) => <li key={m}>{m}</li>)}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={() => append({ name: "", dietaryRestrictions: "", age: undefined as unknown as number, includeDinner: newDinnerIds.length > 0 || !hasDinnerFees, dinnerFeeIds: newDinnerIds, addOnPicks: seedPicks(fees, "attendee") })}
                className="w-full py-8 border-dashed border-2 rounded-3xl text-muted-foreground hover:text-foreground bg-transparent hover:bg-muted/30"
              >
                <Plus className="mr-2 w-5 h-5" /> Add Another Person
              </Button>

              {!isEdit && (
              <div className="bg-card border shadow-sm p-6 md:p-8 rounded-3xl space-y-4">
                <div className="flex items-center gap-3">
                  <div className="bg-rose-100 text-rose-500 w-10 h-10 rounded-full flex items-center justify-center">
                    <Heart className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-serif text-2xl font-bold break-words">{reunion.fundName || "Sponsorship Fund"}</h2>
                    <p className="text-muted-foreground text-sm whitespace-pre-wrap break-words">{reunion.fundDescription || "Help cover costs for family members who need a little assistance."}{"\n"}Your contribution will be recorded under your name.</p>
                  </div>
                </div>
                <FormField
                  control={form.control}
                  name="sponsorshipContribution"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Chip in amount ($)</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          min={0}
                          placeholder="e.g. 50"
                          className="rounded-xl bg-muted/50 border-transparent focus:border-primary w-full md:w-1/2"
                          {...field}
                          value={field.value ?? ""}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              )}
              </>)}

              <div className="lg:hidden">
                {/* Mobile summary duplicate */}
                <div className="bg-primary text-primary-foreground rounded-3xl p-6 shadow-xl mb-6">
                  <h3 className="font-bold mb-4 pb-4 border-b border-primary-foreground/20">Summary</h3>
                  <div className="flex justify-between items-center mb-2">
                    <span>Attendees</span>
                    <span>{feeOnlyMode ? 0 : watchAttendees.length}</span>
                  </div>
                  {electingFee && (
                    <div className="flex justify-between items-center text-sm mb-2" data-testid="summary-branch-fee-mobile">
                      <span className="opacity-90">{feeOption!.label} · {feeOption!.branchName} (once per branch)</span>
                      <span>{money(feeCents)}</span>
                    </div>
                  )}
                  {feeOnlyMode && (
                    <div className="flex justify-between items-center font-bold text-2xl mt-4">
                      <span>Total</span>
                      <span>{money(feeCents)}</span>
                    </div>
                  )}
                  {!feeOnlyMode && !pricingReady && <p className="text-sm mt-4">{pendingPriceMessage}</p>}
                  {!feeOnlyMode && pricingReady && (
                    <>
                      <div className="mb-4 pb-4 border-b border-primary-foreground/20 space-y-1">
                        {feeLines.map((line) => (
                          <div key={line.id} className="flex justify-between items-center text-sm">
                            <span className="opacity-90">{line.label}</span>
                            <span>${line.amount}</span>
                          </div>
                        ))}
                        {Number(watchSponsorshipContribution) > 0 && (
                          <div className="flex justify-between items-center text-sm text-rose-200">
                            <span className="opacity-90">Sponsorship Contribution</span>
                            <span>${watchSponsorshipContribution}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex justify-between items-center font-bold text-2xl">
                        <span>Total</span>
                        <span>{electingFee ? money(Math.round((totalCost ?? 0) * 100) + feeCents) : `$${totalCost}`}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {flowError && (
                <div role="alert" className="rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-sm" data-testid="register-flow-error">
                  <p className="font-bold text-destructive">{flowError.title}</p>
                  <p className="mt-1">{flowError.detail}</p>
                  {flowError.hubLink && (
                    <button type="button" className="mt-2 font-bold text-primary hover:underline" onClick={() => setLocation(eventCodePath(reunion.code))}>
                      Go to the hub
                    </button>
                  )}
                </div>
              )}
              {feeOnlyMode ? (
                <Button type="button" onClick={submitFeeOnly} disabled={electFee.isPending} className="w-full rounded-full py-7 text-lg font-bold shadow-lg hover:-translate-y-1 transition-all">
                  {electFee.isPending ? "Saving..." : `Pay the ${feeOption!.label} only (${money(feeCents)})`}
                </Button>
              ) : (
              <Button type="submit" disabled={!showAttendees || registerMutation.isPending || updateMutation.isPending || electFee.isPending} className="w-full rounded-full py-7 text-lg font-bold shadow-lg hover:-translate-y-1 transition-all">
                {isEdit
                  ? (updateMutation.isPending ? "Saving..." : "Save Changes")
                  : (registerMutation.isPending || electFee.isPending ? "Submitting..." : "Complete Registration")}
              </Button>
              )}
            </form>
          </Form>
        </div>

        <div className="hidden lg:block">
          <div className="bg-card border shadow-sm rounded-3xl p-6 sticky top-24">
            <h3 className="font-serif text-xl font-bold mb-6 flex items-center"><Users className="w-5 h-5 mr-2" /> Registration Summary</h3>
            
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Total Attendees</span>
                <span className="font-bold text-xl">{feeOnlyMode ? 0 : watchAttendees.length}</span>
              </div>
              {electingFee && (
                <div className="flex justify-between items-center rounded-xl bg-primary/5 border border-primary/20 px-3 py-2" data-testid="summary-branch-fee">
                  <span className="text-sm">
                    <span className="font-bold block">{feeOption!.label}</span>
                    <span className="text-muted-foreground text-xs">{feeOption!.branchName} branch · once per branch, paid in full by you</span>
                  </span>
                  <span className="font-bold tabular-nums">{money(feeCents)}</span>
                </div>
              )}
              {feeOnlyMode && (
                <div className="pt-4 border-t border-dashed mt-4">
                  <p className="text-sm text-muted-foreground mb-2">Fee only: no attendees, no registration or dinner cost.</p>
                  <div className="flex justify-between items-end">
                    <span className="text-muted-foreground font-medium">Total Cost</span>
                    <span className="font-serif text-4xl font-bold text-primary">{money(feeCents)}</span>
                  </div>
                </div>
              )}
              {!feeOnlyMode && !pricingReady && <p className="text-sm text-muted-foreground">{pendingPriceMessage}</p>}
              {!feeOnlyMode && pricingReady && (
                <>
                  <div className="space-y-2 pt-2">
                    {feeLines.map((line) => (
                      <div key={line.id} className="flex justify-between items-center">
                        <span className="text-muted-foreground">{line.label}</span>
                        <span className="font-medium">${line.amount}</span>
                      </div>
                    ))}
                    {Number(watchSponsorshipContribution) > 0 && (
                      <div className="flex justify-between items-center text-rose-500">
                        <span className="text-muted-foreground">Sponsorship Contribution</span>
                        <span className="font-medium">${watchSponsorshipContribution}</span>
                      </div>
                    )}
                  </div>
                  
                  <div className="pt-4 border-t border-dashed mt-4">
                    <div className="flex justify-between items-end">
                      <span className="text-muted-foreground font-medium">Total Cost</span>
                      <span className="font-serif text-4xl font-bold text-primary">{electingFee ? money(Math.round((totalCost ?? 0) * 100) + feeCents) : `$${totalCost}`}</span>
                    </div>
                  </div>
                  
                  <div className="bg-muted p-4 rounded-xl mt-6 text-sm">
                    <span className="font-bold block mb-1">How to pay:</span>
                    {reunion.paymentRecipient?.status === "approved" && (reunion.paymentRecipient.paymentHandle || reunion.paymentRecipient.zelleContact || reunion.paymentRecipient.paymentInstructions) ? (
                      <>
                        {reunion.paymentRecipient.paymentHandle && (
                          <>Pay via <span className="font-mono bg-background px-1 rounded">{reunion.paymentRecipient.paymentHandle}</span> after submitting.</>
                        )}
                        {reunion.paymentRecipient.zelleContact && (
                          <span className="block mt-1">
                            {reunion.paymentRecipient.paymentHandle ? "Or send" : "Send"} with Zelle from your own bank's app to{" "}
                            {reunion.paymentRecipient.zelleRecipientName && <><span className="font-bold">{reunion.paymentRecipient.zelleRecipientName}</span> at{" "}</>}
                            <span className="font-mono bg-background px-1 rounded">{reunion.paymentRecipient.zelleContact}</span>.
                          </span>
                        )}
                        {approvedInstructions(reunion.paymentRecipient) && (
                          <div className="mt-3">
                            <SpecialInstructionsNote text={approvedInstructions(reunion.paymentRecipient)!} compact />
                          </div>
                        )}
                      </>
                    ) : (
                      <>Online payment is not configured yet. Your organizers will share payment instructions.</>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
