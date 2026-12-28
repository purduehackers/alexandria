# Comparing retrieval changes

1. State one hypothesis and one change. For example, adding channel names could help recover short responses whose meaning depends on where they were posted.
2. Use the same archive generation, questions, source eligibility rules and result budget on both sides. Keep query and corpus manifests with private artifacts outside Git.
3. Evaluate distinct original messages. A title, an image and a quotation from the same message occupy one result slot. Record references that cannot be searched from the chosen input.
4. Record gains and losses per question. Compare the first screen separately from a larger candidate set. Count every nearby message opened when comparing workflows with equal reading budgets.
5. Blind reviewers to the method. Ask whether a source directly supports a claim, supplies useful context, contradicts it or is irrelevant. Check that dates, speaker identities and later changes support the intended answer.
6. Publish aggregate outcomes, resource costs and the decision. Treat improvements on familiar questions as development results. Check the chosen design on new questions before claiming generalization.

## Reading the historical ledger

The December 2026 study compared 18 questions. D0 and D1 excluded ten references without typed text. H0 through H2 included all 252 references using linked passages. Comparisons are valid within each group. Dense scoring in the original replay used cached normalized BGE vectors and Apple Accelerate. TIN and the source inventory were matched for the hybrid comparison. These are historical offline results. They do not measure the current CLI.

Averaging two representations recovered three more citations at 100 hybrid hits, while the first twelve stayed flat. Those representations used the same underlying encoder. The result cannot establish the benefit of a larger model. Automatic expansion gained nine citations and displaced twelve. This informed the decision to keep conversation reading optional.

The ledger's wins, ties and losses compare numbers of relevant citations per question at 100 results. The work did not measure independent end-to-end answer accuracy.
